// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Zero-decimal ERC20 facade stand-in for a native HTS claim token.
/// Mint/burn/treasury-transfer are privileged to the HTS precompile address,
/// matching what the precompile would do on network.
contract MockClaimToken is ERC20 {
    address private constant HTS = address(0x167);

    modifier onlyHts() {
        require(msg.sender == HTS, "only hts");
        _;
    }

    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function htsMint(address to, uint256 amount) external onlyHts {
        _mint(to, amount);
    }

    function htsBurn(address from, uint256 amount) external onlyHts {
        _burn(from, amount);
    }

    function htsTransfer(address from, address to, uint256 amount) external onlyHts {
        _transfer(from, to, amount);
    }
}
