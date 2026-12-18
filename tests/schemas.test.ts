import { describe, expect, it } from 'vitest';
import {
  announcementSchema, budgetItemUpdateSchema, eventUpdateSchema, financeEntryUpdateSchema, libraryUpdateSchema,
  patchOf, phaseUpdateSchema, reservationUpdateSchema, resourceUpdateSchema, taskStatusUpdateSchema, taskUpdateSchema, userUpdateSchema,
} from '../shared/schemas';

describe('Modifications partielles', () => {
  it('n’ajoutent aucune valeur par défaut qui écraserait des données', () => {
    for (const schema of [
      budgetItemUpdateSchema, eventUpdateSchema, financeEntryUpdateSchema, libraryUpdateSchema, patchOf(announcementSchema.shape),
      phaseUpdateSchema, reservationUpdateSchema, resourceUpdateSchema, taskStatusUpdateSchema, taskUpdateSchema, userUpdateSchema,
    ]) {
      expect(schema.parse({})).toEqual({});
    }
  });
});
