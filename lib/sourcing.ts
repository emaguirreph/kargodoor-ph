/** What a customer can ask our China sourcing team for. Shared by the /sourcing form and its API. */
export const SOURCING_NEEDS = [
  "Find a product",
  "Sample first",
  "Custom or branded products",
  "Corporate gifts / merch",
  "Packaging or product design",
  "Other",
] as const;

export type SourcingNeed = (typeof SOURCING_NEEDS)[number];
