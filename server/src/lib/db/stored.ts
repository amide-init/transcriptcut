import type { EditOperation } from "@transcriptcut/shared/types/edit-operation";
import type { Transcript } from "@transcriptcut/shared/types/transcript";

/**
 * Decoders for the JSON columns Prisma stores as strings. Everything in
 * them was validated with Zod when it was written (lib/validation/*), so
 * reads trust it -- re-validating would turn a schema tightened later into
 * a project that no longer opens.
 */

/** A project's edits, in their stored order. */
export function decodeOperations(rows: readonly { dataJson: string }[]): EditOperation[] {
  return rows.map((row) => decodeOperation(row));
}

export function decodeOperation(row: { dataJson: string }): EditOperation {
  return JSON.parse(row.dataJson) as EditOperation;
}

export function decodeTranscript(row: { id: string; segmentsJson: string }): Transcript {
  return { id: row.id, segments: JSON.parse(row.segmentsJson) };
}

/** An optional JSON column (`null` when the column is empty). */
export function decodeJson<T>(json: string | null | undefined): T | null {
  return json ? (JSON.parse(json) as T) : null;
}
