// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "./Ownable2Step.sol";
import "./X402PolicyEngine.sol";

/**
 * @title X402PaymentFirewall
 * @notice Forwards native CRO payments that pass the policy engine, and stops the rest.
 * @dev Holds no funds between transactions: value is forwarded or returned in the call that brought it.
 *
 *      executePayment  reverts when a rule fails (the revert also undoes any log)
 *      tryPayment      returns the money when a rule fails and records PaymentBlocked on-chain
 *      executeIntent   pays an intent that an agent approved beforehand
 */
contract X402PaymentFirewall is Ownable2Step {
    enum IntentStatus { PENDING, APPROVED, REJECTED, EXECUTED, EXPIRED, CANCELLED }

    struct PaymentIntent {
        bytes32 intentHash;
        address sender;
        address recipient;
        uint256 amount;
        uint256 expiry;
        IntentStatus status;
        uint256 riskScore;
        string reason;
        uint256 createdAt;
    }

    uint256 public constant MAX_VALIDITY = 7 days;

    X402PolicyEngine public immutable policyEngine;
    bool public paused;

    mapping(bytes32 => PaymentIntent) internal intents;
    mapping(address => bytes32[]) internal senderIntents;
    mapping(address => bool) public authorizedAgents;

    uint256 public totalIntents;
    uint256 public totalApproved;
    uint256 public totalRejected;
    uint256 public totalExecuted;
    uint256 public totalBlocked;
    uint256 public totalVolume;

    mapping(address => uint256) public lastPaymentTime;
    /// @notice Seconds a sender must wait between payments. Zero turns it off.
    uint256 public minPaymentInterval;
    /// @notice Direct payments above this need an approved intent. Zero turns it off.
    uint256 public intentThreshold;

    uint256 private entered = 1;

    event IntentRegistered(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, uint256 expiry);
    event IntentApproved(bytes32 indexed intentHash, address indexed agent, uint256 riskScore, string reason);
    event IntentRejected(bytes32 indexed intentHash, address indexed agent, uint256 riskScore, string reason);
    event IntentCancelled(bytes32 indexed intentHash, address indexed sender);
    event PaymentExecuted(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, uint256 timestamp);
    event PaymentBlocked(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, string reason);
    event AgentSet(address indexed agent, bool authorized);
    event MinPaymentIntervalSet(uint256 interval);
    event IntentThresholdSet(uint256 threshold);
    event EmergencyPause(address indexed by, uint256 timestamp);
    event EmergencyUnpause(address indexed by, uint256 timestamp);

    modifier onlyAgent() {
        require(authorizedAgents[msg.sender], "X402Firewall: not agent");
        _;
    }

    modifier nonReentrant() {
        require(entered == 1, "X402Firewall: reentrant call");
        entered = 2;
        _;
        entered = 1;
    }

    constructor(address _policyEngine) {
        require(_policyEngine.code.length > 0, "X402Firewall: invalid policy engine");
        policyEngine = X402PolicyEngine(_policyEngine);
        authorizedAgents[msg.sender] = true;
        emit AgentSet(msg.sender, true);
    }

    // ---- paying ----

    /// @notice Pay `recipient` with the value sent. Reverts with the reason if any rule fails.
    function executePayment(address recipient) external payable nonReentrant {
        (bool ok, string memory reason) = _gate(msg.sender, recipient, msg.value, false);
        if (ok) (ok, reason) = policyEngine.evaluate(msg.sender, recipient, msg.value);
        _requireOk(ok, reason);
        _settle(bytes32(0), recipient);
    }

    /// @notice Like executePayment, but a refused payment is refunded and logged instead of reverting.
    /// @return executed False when the payment was refused and the money came back.
    function tryPayment(address recipient) external payable nonReentrant returns (bool executed) {
        (bool ok, string memory reason) = _gate(msg.sender, recipient, msg.value, false);
        if (ok) (ok, reason) = policyEngine.evaluate(msg.sender, recipient, msg.value);
        if (ok) {
            _settle(bytes32(0), recipient);
            return true;
        }
        totalBlocked++;
        emit PaymentBlocked(bytes32(0), msg.sender, recipient, msg.value, reason);
        _send(msg.sender, msg.value);
    }

    /// @notice Pay an approved intent. The policy rules are checked again at this moment.
    function executeIntent(bytes32 intentHash) external payable nonReentrant {
        PaymentIntent storage intent = _intent(intentHash);
        require(intent.sender == msg.sender, "X402Firewall: not intent sender");
        require(intent.status == IntentStatus.APPROVED, "X402Firewall: not approved");
        require(block.timestamp < intent.expiry, "X402Firewall: expired");
        require(msg.value == intent.amount, "X402Firewall: wrong amount");

        address recipient = intent.recipient;
        (bool ok, string memory reason) = _gate(msg.sender, recipient, msg.value, true);
        if (ok) (ok, reason) = policyEngine.evaluate(msg.sender, recipient, msg.value);
        _requireOk(ok, reason);

        intent.status = IntentStatus.EXECUTED;
        _settle(intentHash, recipient);
    }

    /// @notice What executePayment would do right now, without sending anything.
    function simulatePayment(address sender, address recipient, uint256 amount)
        external
        view
        returns (bool allowed, string memory reason)
    {
        (allowed, reason) = _gate(sender, recipient, amount, false);
        if (allowed) (allowed, reason) = policyEngine.evaluateView(sender, recipient, amount);
    }

    /// @dev The firewall's own rules, checked before the policy engine's.
    function _gate(address sender, address recipient, uint256 amount, bool approved)
        internal
        view
        returns (bool, string memory)
    {
        if (paused) return (false, "Firewall paused");
        if (recipient == address(0)) return (false, "Invalid recipient");
        if (amount == 0) return (false, "Zero amount");
        if (!approved && intentThreshold > 0 && amount > intentThreshold) return (false, "Approved intent required");
        if (minPaymentInterval > 0 && block.timestamp < lastPaymentTime[sender] + minPaymentInterval) {
            return (false, "Rate limited");
        }
        return (true, "");
    }

    function _requireOk(bool ok, string memory reason) internal pure {
        if (!ok) revert(string.concat("X402Firewall: ", reason));
    }

    function _settle(bytes32 intentHash, address recipient) internal {
        lastPaymentTime[msg.sender] = block.timestamp;
        totalExecuted++;
        totalVolume += msg.value;
        emit PaymentExecuted(intentHash, msg.sender, recipient, msg.value, block.timestamp);
        _send(recipient, msg.value);
    }

    function _send(address to, uint256 amount) internal {
        (bool success, ) = payable(to).call{value: amount}("");
        require(success, "X402Firewall: transfer failed");
    }

    // ---- intents ----

    /// @notice Announce a payment so an agent can review it before any money moves.
    function registerIntent(address recipient, uint256 amount, uint256 validFor) external returns (bytes32 intentHash) {
        require(!paused, "X402Firewall: Firewall paused");
        require(recipient != address(0), "X402Firewall: Invalid recipient");
        require(amount > 0, "X402Firewall: Zero amount");
        require(validFor > 0 && validFor <= MAX_VALIDITY, "X402Firewall: invalid validity");

        // totalIntents makes every hash unique
        intentHash = keccak256(abi.encode(block.chainid, address(this), msg.sender, recipient, amount, totalIntents++));
        uint256 expiry = block.timestamp + validFor;
        intents[intentHash] = PaymentIntent(
            intentHash, msg.sender, recipient, amount, expiry, IntentStatus.PENDING, 0, "", block.timestamp
        );
        senderIntents[msg.sender].push(intentHash);
        emit IntentRegistered(intentHash, msg.sender, recipient, amount, expiry);
    }

    function approveIntent(bytes32 intentHash, uint256 riskScore, string calldata reason) external onlyAgent {
        PaymentIntent storage intent = _intent(intentHash);
        require(intent.status == IntentStatus.PENDING, "X402Firewall: not pending");
        require(block.timestamp < intent.expiry, "X402Firewall: expired");
        _decide(intent, IntentStatus.APPROVED, riskScore, reason);
        totalApproved++;
        emit IntentApproved(intentHash, msg.sender, riskScore, reason);
    }

    /// @notice Refuse an intent. Also withdraws an approval that has not been spent yet.
    function rejectIntent(bytes32 intentHash, uint256 riskScore, string calldata reason) external onlyAgent {
        PaymentIntent storage intent = _intent(intentHash);
        require(_open(intent), "X402Firewall: not open");
        _decide(intent, IntentStatus.REJECTED, riskScore, reason);
        totalRejected++;
        emit IntentRejected(intentHash, msg.sender, riskScore, reason);
    }

    function cancelIntent(bytes32 intentHash) external {
        PaymentIntent storage intent = _intent(intentHash);
        require(intent.sender == msg.sender, "X402Firewall: not intent sender");
        require(_open(intent), "X402Firewall: not open");
        intent.status = IntentStatus.CANCELLED;
        emit IntentCancelled(intentHash, msg.sender);
    }

    function _decide(PaymentIntent storage intent, IntentStatus status, uint256 riskScore, string calldata reason) internal {
        require(riskScore <= 100, "X402Firewall: invalid risk score");
        intent.status = status;
        intent.riskScore = riskScore;
        intent.reason = reason;
    }

    function _open(PaymentIntent storage intent) internal view returns (bool) {
        return intent.status == IntentStatus.PENDING || intent.status == IntentStatus.APPROVED;
    }

    function _intent(bytes32 intentHash) internal view returns (PaymentIntent storage intent) {
        intent = intents[intentHash];
        require(intent.createdAt > 0, "X402Firewall: intent not found");
    }

    /// @notice An intent as it stands now. An open intent past its expiry reads as EXPIRED.
    function getIntent(bytes32 intentHash) external view returns (PaymentIntent memory intent) {
        intent = intents[intentHash];
        if (
            intent.createdAt > 0 && block.timestamp >= intent.expiry
                && (intent.status == IntentStatus.PENDING || intent.status == IntentStatus.APPROVED)
        ) intent.status = IntentStatus.EXPIRED;
    }

    function getSenderIntents(address sender) external view returns (bytes32[] memory) {
        return senderIntents[sender];
    }

    function getStats() external view returns (uint256, uint256, uint256, uint256, uint256, uint256) {
        return (totalIntents, totalApproved, totalRejected, totalExecuted, totalBlocked, totalVolume);
    }

    // ---- owner ----

    function addAgent(address agent) external onlyOwner {
        authorizedAgents[agent] = true;
        emit AgentSet(agent, true);
    }

    function removeAgent(address agent) external onlyOwner {
        authorizedAgents[agent] = false;
        emit AgentSet(agent, false);
    }

    function setMinPaymentInterval(uint256 interval) external onlyOwner {
        minPaymentInterval = interval;
        emit MinPaymentIntervalSet(interval);
    }

    function setIntentThreshold(uint256 threshold) external onlyOwner {
        intentThreshold = threshold;
        emit IntentThresholdSet(threshold);
    }

    function pause() external onlyOwner {
        paused = true;
        emit EmergencyPause(msg.sender, block.timestamp);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit EmergencyUnpause(msg.sender, block.timestamp);
    }
}
