// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "../X402PaymentFirewall.sol";

/// @dev Test helper: tries to pay again from inside the payment it is receiving.
contract Reentrant {
    X402PaymentFirewall private immutable firewall;

    constructor(X402PaymentFirewall _firewall) payable {
        firewall = _firewall;
    }

    receive() external payable {
        firewall.executePayment{value: 1}(msg.sender);
    }
}
