use anchor_lang::prelude::*;

// PDA seeds. The same bytes are used in every #[account(seeds = ...)] and in the
// signer seeds of every transfer out of the vault; they must never differ.
#[constant]
pub const GAME_SEED: &[u8] = b"game";

#[constant]
pub const VAULT_SEED: &[u8] = b"vault";

#[constant]
pub const PLAYER_SEED: &[u8] = b"player";

// The treasury's cut of the pot, in basis points: 1000 = 10%.
#[constant]
pub const FEE_BPS: u64 = 1_000;

pub const BPS_DENOMINATOR: u64 = 10_000;
