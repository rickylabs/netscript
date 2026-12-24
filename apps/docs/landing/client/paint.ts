/** Code that the browser writes. It has the colours of the code from the server. */
import { type CommandRun, readCommand } from '../command.ts';
import { readCode } from '../inline-code.ts';
import type { CodePiece } from '../model.ts';
import { pieceClass } from '../syntax.ts';

export function paintPieces(pieces: readonly CodePiece[]): (string | HTMLElement)[] {
  return pieces.map(([text, syntax]) => {
    const name = pieceClass(syntax);
    if (!name) return text;
    const piece = document.createElement('i');
    piece.className = name;
    piece.textContent = text;
    return piece;
  });
}

function paintRun({ kept, pieces, goesOn }: CommandRun, index: number): (string | HTMLElement)[] {
  const before = goesOn ? [document.createElement('wbr')] : index > 0 ? [' '] : [];
  if (!kept) return [...before, ...paintPieces(pieces)];
  const run = document.createElement('span');
  run.className = 'nb';
  run.append(...paintPieces(pieces));
  return [...before, run];
}

export function writeCommand(field: Element, command: string): void {
  field.replaceChildren(...readCommand(command).flatMap(paintRun));
}

/** Write a statement, a request or a value. */
export function writeCode(field: Element, code: string): void {
  field.replaceChildren(...paintPieces(readCode(code)));
}
