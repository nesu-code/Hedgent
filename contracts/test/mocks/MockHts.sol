// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {MockClaimToken} from "./MockClaimToken.sol";

/// @dev Minimal mock of the HTS precompile, etched at address(0x167) in tests.
/// Mint/burn act on the caller (the vault, standing in as treasury). A nonzero
/// forcedCode makes the next-and-every call fail with that response code until cleared.
/// This proves only how the market handles response codes, not native network behavior.
contract MockHts {
    int64 public forcedCode;
    address public lastAssociatedAccount;
    address public lastAssociatedToken;

    function setForcedCode(int64 code) external {
        forcedCode = code;
    }

    function mintToken(address token, int64 amount, bytes[] memory)
        external
        returns (int64 responseCode, int64 newTotalSupply, int64[] memory serialNumbers)
    {
        if (forcedCode != 0) return (forcedCode, 0, new int64[](0));
        MockClaimToken(token).htsMint(msg.sender, uint64(amount));
        return (22, int64(uint64(MockClaimToken(token).totalSupply())), new int64[](0));
    }

    function burnToken(address token, int64 amount, int64[] memory)
        external
        returns (int64 responseCode, int64 newTotalSupply)
    {
        if (forcedCode != 0) return (forcedCode, 0);
        MockClaimToken(token).htsBurn(msg.sender, uint64(amount));
        return (22, int64(uint64(MockClaimToken(token).totalSupply())));
    }

    function associateToken(address account, address token) external returns (int64 responseCode) {
        lastAssociatedAccount = account;
        lastAssociatedToken = token;
        return forcedCode == 0 ? int64(22) : forcedCode;
    }

    function transferToken(address token, address sender, address recipient, int64 amount)
        external
        returns (int64 responseCode)
    {
        if (forcedCode != 0) return forcedCode;
        MockClaimToken(token).htsTransfer(sender, recipient, uint64(amount));
        return 22;
    }
}
