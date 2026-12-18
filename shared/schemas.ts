import { z } from 'zod';
import { ALL_PERMISSIONS } from './permissions';

export const ALL_PERMISSION_KEYS = ALL_PERMISSIONS as [string, ...string[]];

export const idSchema = z.coerce.number().int().positive();
const isoDateTime = z
  .string()
  .min(10)
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Date ou heure invalide');
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide (AAAA-MM-JJ)');
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v == null || v === '' ? null : v));
const idList = z.array(z.number().int().positive()).max(100);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Couleur hexadécimale attendue');

export const passwordSchema = z
  .string()
  .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
  .max(200, 'Le mot de passe est trop long.')
  .regex(/[A-Za-z]/, 'Le mot de passe doit contenir au moins une lettre.')
  .regex(/\d/, 'Le mot de passe doit contenir au moins un chiffre.');

export const loginSchema = z.object({
  email: z.string().trim().email('Adresse e-mail invalide.').max(200),
  password: z.string().min(1, 'Mot de passe requis.').max(200),
});

export const profileUpdateSchema = z.object({
  firstName: z.string().trim().min(2, 'Prénom trop court.').max(80),
  lastName: z.string().trim().min(2, 'Nom trop court.').max(80),
  phone: nullableText(40),
  bio: nullableText(1000),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Mot de passe actuel requis.'),
  newPassword: passwordSchema,
});

export const userCreateSchema = z.object({
  firstName: z.string().trim().min(2, 'Prénom trop court.').max(80),
  lastName: z.string().trim().min(2, 'Nom trop court.').max(80),
  email: z.string().trim().email('Adresse e-mail invalide.').max(200),
  phone: nullableText(40),
  bio: nullableText(1000),
  password: passwordSchema,
  roleIds: idList.min(1, 'Sélectionnez au moins un rôle.'),
  status: z.enum(['active', 'disabled']).default('active'),
});

export const userUpdateSchema = z.object({
  firstName: z.string().trim().min(2).max(80).optional(),
  lastName: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().email('Adresse e-mail invalide.').max(200).optional(),
  phone: nullableText(40).optional(),
  bio: nullableText(1000).optional(),
  password: passwordSchema.optional().or(z.literal('').transform(() => undefined)),
  roleIds: idList.min(1, 'Sélectionnez au moins un rôle.').optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

export const roleSchema = z.object({
  name: z.string().trim().min(2, 'Nom du rôle trop court.').max(80),
  description: z.string().trim().max(500).default(''),
  permissions: z.array(z.enum(ALL_PERMISSION_KEYS)).max(100),
});

export const taskStatusCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nom du statut trop court.').max(40),
  color: hexColor.default('#64748b'),
  isDone: z.boolean().default(false),
  position: z.number().int().min(0).max(1000).optional(),
});

export const taskStatusUpdateSchema = taskStatusCreateSchema.partial();

const eventFields = {
  name: z.string().trim().min(3, 'Le nom doit contenir au moins 3 caractères.').max(160),
  description: z.string().trim().max(5000).default(''),
  location: z.string().trim().max(200).default(''),
  venueId: z.number().int().positive().nullable().optional(),
  startAt: isoDateTime,
  endAt: isoDateTime,
  status: z.enum(['draft', 'planned', 'ongoing', 'completed', 'cancelled']).default('planned'),
  managerId: z.number().int().positive().nullable().optional(),
  team: z
    .array(
      z.object({
        userId: z.number().int().positive(),
        teamRole: z.string().trim().max(80).default(''),
      }),
    )
    .max(100)
    .optional()
    .default([]),
};

export const eventCreateSchema = z
  .object(eventFields)
  .refine((d) => new Date(d.endAt).getTime() >= new Date(d.startAt).getTime(), {
    message: 'La date de fin doit être postérieure à la date de début.',
    path: ['endAt'],
  });

export const eventUpdateSchema = z
  .object(eventFields)
  .partial()
  .refine((d) => !d.startAt || !d.endAt || new Date(d.endAt).getTime() >= new Date(d.startAt).getTime(), {
    message: 'La date de fin doit être postérieure à la date de début.',
    path: ['endAt'],
  });

export const phaseCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nom de phase trop court.').max(100),
  description: z.string().trim().max(1000).default(''),
  startDate: dateOnly.nullish().or(z.literal('').transform(() => null)),
  endDate: dateOnly.nullish().or(z.literal('').transform(() => null)),
});

export const phaseUpdateSchema = phaseCreateSchema.partial();

export const teamMemberSchema = z.object({
  userId: z.number().int().positive(),
  teamRole: z.string().trim().max(80).default(''),
});

const taskFields = {
  title: z.string().trim().min(3, 'Le titre doit contenir au moins 3 caractères.').max(200),
  description: z.string().trim().max(5000).default(''),
  eventId: z.number().int().positive().nullable().optional(),
  phaseId: z.number().int().positive().nullable().optional(),
  statusId: z.number().int().positive().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  dueDate: isoDateTime.nullable().optional().or(z.literal('').transform(() => null)),
  startDate: isoDateTime.nullable().optional().or(z.literal('').transform(() => null)),
  assigneeIds: idList.optional().default([]),
  dependsOnIds: idList.optional(),
};

export const taskCreateSchema = z.object(taskFields);
export const taskUpdateSchema = z.object(taskFields).partial();

export const subtaskCreateSchema = z.object({
  title: z.string().trim().min(1, 'Intitulé requis.').max(200),
});
export const subtaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  isDone: z.boolean().optional(),
});

export const dependencySchema = z.object({ dependsOnTaskId: z.number().int().positive() });

export const commentCreateSchema = z.object({
  entityType: z.enum(['event', 'task']),
  entityId: z.number().int().positive(),
  body: z.string().trim().min(1, 'Le commentaire ne peut pas être vide.').max(5000),
});
export const commentUpdateSchema = z.object({ body: z.string().trim().min(1).max(5000) });

export const announcementSchema = z.object({
  title: z.string().trim().min(3, 'Titre trop court.').max(160),
  body: z.string().trim().min(3, 'Message trop court.').max(5000),
  pinned: z.boolean().default(false),
});

export const resourceFields = {
  name: z.string().trim().min(2, 'Nom trop court.').max(120),
  category: z.enum(['sound', 'lighting', 'furniture', 'computer', 'vehicle', 'staging', 'other']),
  description: z.string().trim().max(2000).default(''),
  quantityTotal: z.coerce.number().int().min(1, 'Quantité minimale : 1.').max(100000),
  condition: z.enum(['new', 'good', 'worn', 'damaged']).default('good'),
  status: z.enum(['active', 'maintenance', 'retired']).default('active'),
  serialNumber: nullableText(120),
  purchaseDate: dateOnly.nullable().optional().or(z.literal('').transform(() => null)),
  purchaseValueCents: z.number().int().min(0).nullable().optional(),
  storageLocation: nullableText(120),
};
export const resourceCreateSchema = z.object(resourceFields);
export const resourceUpdateSchema = z.object(resourceFields).partial();

export const reservationFields = {
  resourceId: z.number().int().positive(),
  eventId: z.number().int().positive().nullable().optional(),
  quantity: z.coerce.number().int().min(1, 'Quantité minimale : 1.').max(100000),
  startAt: isoDateTime,
  endAt: isoDateTime,
  notes: z.string().trim().max(1000).default(''),
};
export const reservationCreateSchema = z
  .object(reservationFields)
  .refine((d) => new Date(d.endAt).getTime() > new Date(d.startAt).getTime(), {
    message: 'La fin de réservation doit être après le début.',
    path: ['endAt'],
  });
export const reservationUpdateSchema = z
  .object(reservationFields)
  .partial()
  .refine((d) => !d.startAt || !d.endAt || new Date(d.endAt).getTime() > new Date(d.startAt).getTime(), {
    message: 'La fin de réservation doit être après le début.',
    path: ['endAt'],
  });

export const venueSchema = z.object({
  name: z.string().trim().min(2, 'Nom trop court.').max(160),
  address: z.string().trim().max(300).default(''),
  capacity: z.coerce.number().int().min(0).max(1000000).nullable().optional(),
  contactName: nullableText(120),
  email: z.union([z.string().trim().email('E-mail invalide.').max(200), z.literal('')]).nullish().transform((v) => (v ? v : null)),
  phone: nullableText(40),
  notes: z.string().trim().max(2000).default(''),
});
export const venueUpdateSchema = venueSchema.partial();

export const providerSchema = z.object({
  name: z.string().trim().min(2, 'Nom trop court.').max(160),
  service: z.string().trim().max(160).default(''),
  contactName: nullableText(120),
  email: z.union([z.string().trim().email('E-mail invalide.').max(200), z.literal('')]).nullish().transform((v) => (v ? v : null)),
  phone: nullableText(40),
  address: z.string().trim().max(300).default(''),
  notes: z.string().trim().max(2000).default(''),
});
export const providerUpdateSchema = providerSchema.partial();

export const contactSchema = z.object({
  name: z.string().trim().min(2, 'Nom trop court.').max(160),
  organization: z.string().trim().max(160).default(''),
  roleTitle: z.string().trim().max(160).default(''),
  email: z.union([z.string().trim().email('E-mail invalide.').max(200), z.literal('')]).nullish().transform((v) => (v ? v : null)),
  phone: nullableText(40),
  address: z.string().trim().max(300).default(''),
  notes: z.string().trim().max(2000).default(''),
});
export const contactUpdateSchema = contactSchema.partial();

export const budgetItemSchema = z.object({
  category: z.string().trim().min(1, 'Catégorie requise.').max(80),
  label: z.string().trim().max(160).default(''),
  plannedCents: z.number().int().min(0, 'Montant invalide.').max(1_000_000_000),
  notes: z.string().trim().max(1000).default(''),
});
export const budgetItemUpdateSchema = budgetItemSchema.partial();

export const financeEntryFields = {
  kind: z.enum(['expense', 'income']),
  category: z.string().trim().min(1, 'Catégorie requise.').max(80),
  label: z.string().trim().min(2, 'Libellé trop court.').max(200),
  amountCents: z.number().int().min(1, 'Le montant doit être supérieur à zéro.').max(1_000_000_000),
  entryDate: dateOnly,
  dueDate: dateOnly.nullable().optional().or(z.literal('').transform(() => null)),
  paymentStatus: z.enum(['pending', 'paid']).default('pending'),
  paymentMethod: z.enum(['transfer', 'card', 'cash', 'check', 'other']).nullable().optional(),
  invoiceNumber: nullableText(80),
  invoiceDate: dateOnly.nullable().optional().or(z.literal('').transform(() => null)),
  counterparty: nullableText(160),
  notes: z.string().trim().max(2000).default(''),
};
export const financeEntryCreateSchema = z.object(financeEntryFields);
export const financeEntryUpdateSchema = z.object(financeEntryFields).partial();

export const conversationSchema = z.object({
  userIds: idList.min(1, 'Sélectionnez au moins un membre.'),
  title: z.string().trim().max(120).optional(),
});

export const messageSchema = z.object({
  body: z.string().trim().min(1, 'Le message ne peut pas être vide.').max(5000),
});

export const attachmentQuerySchema = z.object({
  entityType: z.enum(['event', 'task', 'finance_entry']),
  entityId: z.coerce.number().int().positive(),
});

export const libraryMetaSchema = z.object({
  title: z.string().trim().min(2, 'Titre trop court.').max(160),
  description: z.string().trim().max(1000).default(''),
  category: z.enum(['contract', 'authorization', 'plan', 'invoice', 'charter', 'other']).default('other'),
});

export const libraryUpdateSchema = libraryMetaSchema.partial();

export type LoginInput = z.infer<typeof loginSchema>;
export type EventCreateInput = z.infer<typeof eventCreateSchema>;
export type TaskCreateInput = z.infer<typeof taskCreateSchema>;
export type UserCreateInput = z.infer<typeof userCreateSchema>;
