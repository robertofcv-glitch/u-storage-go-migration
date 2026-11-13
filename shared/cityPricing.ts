import { z } from "zod";

const decimal = (places: number, max: number, positive = false) => z.string()
  .regex(new RegExp(`^\\d+(?:\\.\\d{1,${places}})?$`), "Usa un número decimal válido.")
  .refine(value => Number(value) <= max && (positive ? Number(value) > 0 : Number(value) >= 0),
    "El valor está fuera del rango permitido.");
const money = decimal(2, 99999999.99);
export const cityGeneralPricingSchema = z.object({
  baseCostPerKm: money.nullable().optional(),
  baseCostPerItem: money.nullable().optional(),
  laborCostPerHour: money.nullable().optional(),
  extraMoverRate: money.optional(),
  moverHourlyRate: money.optional(),
  complicatedMoveMultiplier: decimal(2, 99.99, true).optional(),
  defaultDistanceKm: decimal(2, 99999999.99, true).optional(),
}).strict().refine(value => Object.keys(value).length > 0, "No hay precios para guardar.");

export const cityTruckPricingSchema = z.object({
  truckTypeId: z.string().min(1).max(100),
  baseRate: money,
  hourlyRate: money,
  perKmRate: money,
  baseServiceHours: decimal(1, 999.9, true).default("3.0"),
  includedMovers: z.number().int().min(1).max(100).default(2),
}).strict();

export const cityTruckActivationSchema = z.object({
  selections: z.array(z.object({
    truckTypeId: z.string().min(1).max(100),
    quotingEnabled: z.boolean(),
  }).strict()).max(200).refine(rows => new Set(rows.map(row => row.truckTypeId)).size === rows.length,
    "No repitas tipos de camión."),
}).strict();
