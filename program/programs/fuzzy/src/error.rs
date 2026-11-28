use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("The start time must be in the future")]
    StartTimeInPast,
    #[msg("The entry fee is below the rent-exempt minimum of the vault")]
    EntryFeeTooLow,
    #[msg("The refund delay cannot be negative")]
    InvalidRefundDelay,
    #[msg("This game is not open")]
    GameNotOpen,
    #[msg("The game has already started")]
    GameAlreadyStarted,
    #[msg("The game has not started yet")]
    GameNotStarted,
    #[msg("Winners must be passed as pairs: player ticket, then wallet")]
    InvalidWinnerAccounts,
    #[msg("This account is not a player ticket of this game")]
    InvalidPlayerTicket,
    #[msg("The wallet does not match the player ticket")]
    WalletMismatch,
    #[msg("Winner wallets must be in strictly ascending order, without duplicates")]
    WinnersNotSorted,
    #[msg("A refund is not available yet")]
    RefundNotAvailable,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
