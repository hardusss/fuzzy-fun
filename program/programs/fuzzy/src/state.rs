use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug)]
pub enum GameStatus {
    // Players can join and leave until the start; the host can settle after it.
    Open,
    // Winners were paid. Final.
    Settled,
    // Nobody won. Every player takes their entry back with `refund`.
    Cancelled,
}

// One game. PDA: ["game", host, game_id (u64, little-endian)].
#[account]
#[derive(InitSpace)]
pub struct Game {
    // The agent. Only this key can settle.
    pub host: Pubkey,
    // Receives the fee and whatever the equal split leaves over.
    pub treasury: Pubkey,
    pub game_id: u64,
    // Lamports each player pays into the vault.
    pub entry_fee: u64,
    // Unix seconds. Joining and leaving stop here; settling starts here.
    pub start_time: i64,
    // Seconds after the start before players may refund a game the host never settled.
    pub refund_delay: i64,
    pub player_count: u32,
    pub status: GameStatus,
    pub bump: u8,
    pub vault_bump: u8,
}

// A ticket: "this wallet paid for this game". PDA: ["player", game, wallet].
// Its existence is the proof, and the same PDA cannot be created twice,
// so a wallet cannot join the same game twice.
#[account]
#[derive(InitSpace)]
pub struct Player {
    pub game: Pubkey,
    pub wallet: Pubkey,
    pub bump: u8,
}
