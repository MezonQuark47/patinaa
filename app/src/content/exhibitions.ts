/**
 * Exhibitions are curated by the Patinaa team and live in the repository: a show
 * is a short essay and a few rooms, each hung from one collection. A room can
 * name the pieces it wants; otherwise it shows the whole collection.
 */
export type Room = {
  title: string;
  text: string;
  collection: string;
  /** Piece names to hang, in this order. Leave out to hang the whole collection. */
  pieces?: string[];
};

export type Exhibition = {
  slug: string;
  title: string;
  dek: string;
  curator: string;
  /** ISO dates. */
  opens: string;
  closes?: string;
  essay: string[];
  rooms: Room[];
};

export const EXHIBITIONS: Exhibition[] = [
  {
    slug: "slow-metal",
    title: "Slow Metal",
    dek: "Generative plates that age the way bronze does: by weather, by time, by being handled.",
    curator: "Patinaa",
    opens: "2026-12-10",
    essay: [
      "Every plate in this show begins as the same thing: a sheet of copper alloy, drawn from a seed. What happens next is chemistry. Some seeds spread verdigris in wide continents across the surface; others keep a bright skin and only bloom at the edges. None of it is painted. The pattern is the metal's own record of how it was made.",
      "The two collections hung here were cast by different hands and read differently. Foundry Proofs stays close to the furnace: quench lines, sprues, the first pour. Harbour Bells takes the same metal down to the water, where salt does the work. Seen side by side, they make the case that a generative system is not one look but a material with a temperament.",
      "The show closes with two lots that went under the hammer on Patinaa. Their provenance, like every piece here, is on chain: who cast it, who held it, what it sold for.",
    ],
    rooms: [
      {
        title: "The foundry",
        text: "Six proofs from the casting floor, from the first pour to the sprue that fed it. Same furnace, six seeds, and no two plates took the air the same way.",
        collection: "tahk0GK5gKxLcNBlhpKzVZ-PZUY96WoEQ4RouypXfck6eY",
        pieces: ["First Pour", "Quench", "Bell Metal", "Lost Wax", "Sprue", "Verdigris Study I"],
      },
      {
        title: "The harbour",
        text: "Four plates left out in sea air. Most of the bronze still shows; the green gathers at the edges, the way it does on a hull.",
        collection: "taAL7pXrwIRAizhXnEb-i2HCR-NNKv3yJuipogxy_pVKOT",
        pieces: ["Buoy No. 4", "Low Tide", "Night Ferry", "Salt Bloom"],
      },
      {
        title: "Under the hammer",
        text: "Two lots sold at auction on Patinaa, each bid written to the chain as it came in.",
        collection: "taCXd6PdN57gRKHHsyiAhjCFLjFJFVYGxzEDIVBXqvgyoj",
        pieces: ["Lot 1, Bell Bronze", "Lot 2, Speculum"],
      },
    ],
  },
];
