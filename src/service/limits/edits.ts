// What is checked about an edit before anything is done for it: whether it can ever be applied, and how
// much it changes. Both follow from the operation alone and cost microseconds.
import {digBricks, EditRefusedError, type ProfileParameters} from '@planet/core';
import type {EditOperation} from '@planet/protocol';

/**
 * Why an edit can never be applied, or null when it can. The limit is on the bricks one operation
 * changes, `maxEditReachBricks`; a larger one is to be split.
 *
 * The core can still refuse a dig because of the world it is made in. That is another matter: it is
 * recorded, as a rejection.
 */
export function editRefusal(operation: EditOperation, parameters: ProfileParameters): string | null {
  try {
    digBricks(operation, parameters);
    return null;
  } catch (error) {
    if (error instanceof EditRefusedError) return error.message;
    throw error;
  }
}

/** The bricks an edit changes, which is what the products it makes anew go with. */
export function editWork(operation: EditOperation, parameters: ProfileParameters): number {
  return digBricks(operation, parameters).length;
}
