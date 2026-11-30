import z from 'zod';

// only required for made-to-measure pieces — which fields each product needs
// is enforced in the controller (see requiredMeasurements), not here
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
