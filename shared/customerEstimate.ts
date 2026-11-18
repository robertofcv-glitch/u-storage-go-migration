/** Historical customer-calculation read DTO, not a sent/seen receipt. */
export type CustomerEstimate = {
  estimatedCost: number;
  estimatedCostHigh: number;
  currency: string;
  communicationVerified: false;
  recordedAt: string;
  truckRecommendation: {
    breakdown?: Array<{ name: string; count: number }>;
    recommendedTruck?: string | null;
    truckCount?: number;
    includedMovers: number | null;
    estimatedHours: number | null;
    /** Size-rule explanation saved with this calculation (absent on older evidence). */
    sizeConstraint?: import("./truckSizeConstraint").SizeConstraintEvidence;
  };
  totalItems: number | null;
  totalWeightKg: number | null;
  totalVolumeM3: number | null;
};
