// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "./Ownable2Step.sol";

/**
 * @title X402PolicyEngine
 * @notice The spending rules, and how much each sender has used of its daily cap.
 * @dev One internal check backs both the simulation and the enforcing call, so they cannot disagree.
 *      Only registered enforcers may call `evaluate`, because it consumes the sender's daily cap.
 */
contract X402PolicyEngine is Ownable2Step {
    /// @notice Contracts allowed to consume daily caps (the firewall).
    mapping(address => bool) public enforcers;

    // Global rules. Zero means no limit.
    uint256 public globalMaxPayment = 10_000 ether;
    uint256 public globalDailyLimit = 50_000 ether;
    bool public globalWhitelistEnabled;

    // Per sender. A zero limit falls back to the global one.
    mapping(address => uint256) public senderMaxPayment;
    mapping(address => uint256) public senderDailyLimit;
    mapping(address => bool) public senderBlocked;
    mapping(address => bool) public senderAllowlistEnabled;

    // Per recipient
    mapping(address => bool) public recipientBlacklist;
    mapping(address => bool) public recipientWhitelist;

    // Per sender and recipient
    mapping(address => mapping(address => bool)) public senderRecipientAllowed;
    mapping(address => mapping(address => uint256)) public senderRecipientMax;

    // Daily window: opens with a payment, and resets 24 hours later
    mapping(address => uint256) public senderDailySpent;
    mapping(address => uint256) public senderDayStart;

    event EnforcerSet(address indexed enforcer, bool allowed);
    event PolicyUpdated(string policy, address indexed sender, address indexed recipient, uint256 value);

    /// @notice Check a payment and, if it passes, count it against the sender's daily cap.
    function evaluate(address sender, address recipient, uint256 amount)
        external
        returns (bool allowed, string memory reason)
    {
        require(enforcers[msg.sender], "X402Policy: not enforcer");
        (allowed, reason) = _check(sender, recipient, amount);
        if (allowed) {
            if (block.timestamp >= senderDayStart[sender] + 1 days) {
                senderDayStart[sender] = block.timestamp;
                senderDailySpent[sender] = amount;
            } else {
                senderDailySpent[sender] += amount;
            }
        }
    }

    /// @notice The same check without counting anything.
    function evaluateView(address sender, address recipient, uint256 amount)
        external
        view
        returns (bool allowed, string memory reason)
    {
        return _check(sender, recipient, amount);
    }

    function _check(address sender, address recipient, uint256 amount) internal view returns (bool, string memory) {
        if (senderBlocked[sender]) return (false, "Sender is blocked");
        if (recipientBlacklist[recipient]) return (false, "Recipient is blacklisted");
        if (globalWhitelistEnabled && !recipientWhitelist[recipient]) return (false, "Recipient not whitelisted");

        uint256 max = senderMaxPayment[sender];
        if (max == 0) max = globalMaxPayment;
        if (max > 0 && amount > max) return (false, "Amount exceeds maximum");

        uint256 recipientMax = senderRecipientMax[sender][recipient];
        if (recipientMax > 0 && amount > recipientMax) return (false, "Amount exceeds recipient limit");

        if (amount > getDailyRemaining(sender)) return (false, "Daily limit exceeded");

        if (senderAllowlistEnabled[sender] && !senderRecipientAllowed[sender][recipient]) {
            return (false, "Recipient not allowed for sender");
        }
        return (true, "Policy checks passed");
    }

    function getDailySpent(address sender) public view returns (uint256) {
        return block.timestamp >= senderDayStart[sender] + 1 days ? 0 : senderDailySpent[sender];
    }

    /// @return What the sender can still spend today, or the maximum uint256 when there is no cap.
    function getDailyRemaining(address sender) public view returns (uint256) {
        uint256 limit = senderDailyLimit[sender];
        if (limit == 0) limit = globalDailyLimit;
        if (limit == 0) return type(uint256).max;
        uint256 spent = getDailySpent(sender);
        return spent >= limit ? 0 : limit - spent;
    }

    // ---- owner ----

    function setEnforcer(address enforcer, bool allowed) external onlyOwner {
        enforcers[enforcer] = allowed;
        emit EnforcerSet(enforcer, allowed);
    }

    function setGlobalMaxPayment(uint256 max) external onlyOwner {
        globalMaxPayment = max;
        emit PolicyUpdated("globalMaxPayment", address(0), address(0), max);
    }

    function setGlobalDailyLimit(uint256 limit) external onlyOwner {
        globalDailyLimit = limit;
        emit PolicyUpdated("globalDailyLimit", address(0), address(0), limit);
    }

    function setGlobalWhitelistEnabled(bool enabled) external onlyOwner {
        globalWhitelistEnabled = enabled;
        emit PolicyUpdated("globalWhitelistEnabled", address(0), address(0), enabled ? 1 : 0);
    }

    function setSenderMaxPayment(address sender, uint256 max) external onlyOwner {
        senderMaxPayment[sender] = max;
        emit PolicyUpdated("senderMaxPayment", sender, address(0), max);
    }

    function setSenderDailyLimit(address sender, uint256 limit) external onlyOwner {
        senderDailyLimit[sender] = limit;
        emit PolicyUpdated("senderDailyLimit", sender, address(0), limit);
    }

    function blockSender(address sender, bool blocked) external onlyOwner {
        senderBlocked[sender] = blocked;
        emit PolicyUpdated("senderBlocked", sender, address(0), blocked ? 1 : 0);
    }

    function setSenderAllowlistEnabled(address sender, bool enabled) external onlyOwner {
        senderAllowlistEnabled[sender] = enabled;
        emit PolicyUpdated("senderAllowlistEnabled", sender, address(0), enabled ? 1 : 0);
    }

    function blacklistRecipient(address recipient, bool blacklisted) external onlyOwner {
        recipientBlacklist[recipient] = blacklisted;
        emit PolicyUpdated("recipientBlacklist", address(0), recipient, blacklisted ? 1 : 0);
    }

    function whitelistRecipient(address recipient, bool whitelisted) external onlyOwner {
        recipientWhitelist[recipient] = whitelisted;
        emit PolicyUpdated("recipientWhitelist", address(0), recipient, whitelisted ? 1 : 0);
    }

    function setSenderRecipientAllowed(address sender, address recipient, bool allowed) external onlyOwner {
        senderRecipientAllowed[sender][recipient] = allowed;
        emit PolicyUpdated("senderRecipientAllowed", sender, recipient, allowed ? 1 : 0);
    }

    function setSenderRecipientMax(address sender, address recipient, uint256 max) external onlyOwner {
        senderRecipientMax[sender][recipient] = max;
        emit PolicyUpdated("senderRecipientMax", sender, recipient, max);
    }
}
