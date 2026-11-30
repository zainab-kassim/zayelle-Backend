import z from 'zod';

// required fields per product are checked in cart.controller
export const measurementsSchema = z.object({
  bust: z.number().positive().optional(),
  waist: z.number().positive().optional(),
  hip: z.number().positive().optional(),
  length: z.number().positive().optional(),
});

export const addToCartSchema = z.object({
  productid: z.number().positive(),
  quantity: z.number().min(1),
  size: z.string(),
  measurements: measurementsSchema.optional(),
});
