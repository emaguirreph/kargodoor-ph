/** What a customer can ask our China sourcing team for. Shared by the /sourcing form and its API. */
export const SOURCING_NEEDS = [
  "Product sourcing",
  "Toys & gift items",
  "Brand merch / SWAG",
  "Corporate gifts",
  "Packaging or product design",
  "Other",
] as const;

export type SourcingNeed = (typeof SOURCING_NEEDS)[number];
