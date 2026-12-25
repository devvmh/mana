import type { RngState } from '@mana/engine';

/**
 * A bot chooses commands for one player from that player's view.
 * The view and command types are placeholders until the engine has game state (M1).
 */
export interface Bot<View = unknown, Command = unknown> {
  readonly name: string;
  chooseCommands(view: View, rng: RngState): Command[];
}
