import { z } from "zod";

const isoTimestampSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Invalid ISO timestamp"
  });

export const interactionPayloadSchema = z
  .object({
    userId: z.string().trim().min(1),
    movieId: z.string().trim().min(1),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(2000).transform((value) => value.trim()),
    createdAt: isoTimestampSchema
  })
  .strict();

export const interactionCreatedEventSchema = z
  .object({
    eventId: z.string().trim().min(1),
    type: z.literal("interaction.created"),
    version: z.literal(1),
    occurredAt: isoTimestampSchema,
    payload: interactionPayloadSchema
  })
  .strict();

export type InteractionCreatedEvent = z.infer<typeof interactionCreatedEventSchema>;
