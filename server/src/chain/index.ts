import { Connection } from '@solana/web3.js';
import type { Config } from '../lib/config';
import { ProgramAdapter } from './program';
import { TransferAdapter } from './transfer';
import type { ChainAdapter } from './types';

export function createChain(cfg: Config): ChainAdapter {
  if (cfg.chainMode === 'program') {
    if (!cfg.programId) throw new Error('PROGRAM_ID is required when CHAIN_MODE=program');
    return new ProgramAdapter(
      new Connection(cfg.solanaRpc, 'confirmed'),
      cfg.agent,
      cfg.treasury,
      cfg.programId,
      cfg.refundDelaySeconds,
    );
  }
  return new TransferAdapter(new Connection(cfg.solanaRpc, 'confirmed'), cfg.agent, cfg.treasury);
}
