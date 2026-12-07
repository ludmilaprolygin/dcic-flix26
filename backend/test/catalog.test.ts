import Fastify, { type FastifyInstance } from "fastify";
import { ObjectId, type Db, type Document } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerGenreRoutes } from "../src/routes/genres.js";
import { registerMovieRoutes } from "../src/routes/movies.js";
import { registerRecommendationRoutes } from "../src/routes/recommendations.js";
import { registerUserRoutes } from "../src/routes/users.js";

const ids = {
  a: new ObjectId("573a1390f29313caabcd4135"),
  b: new ObjectId("573a1390f29313caabcd4136"),
  c: new ObjectId("573a1390f29313caabcd4137")
};

const movieDocs: Document[] = [
  { _id: ids.a, title: "Alpha", year: 2001, runtime: 90, rated: "PG", imdb: { rating: 7.1, votes: 100 } },
  { _id: ids.b, title: "Beta", year: 1999, runtime: "", rated: "", imdb: { rating: "", votes: 50 } },
  { _id: ids.c, title: "Gamma", year: 2010, imdb: { rating: 8, votes: 10 } }
];

// Estadísticas "agrupadas" que devolvería el $group de reseñas.
const statsRows = [
  { _id: ids.a.toHexString(), count: 3, average: 3.3333 },
  { _id: ids.c.toHexString(), count: 1, average: 5 }
];

const cursor = (rows: Document[]) => ({ toArray: vi.fn().mockResolvedValue(rows) });

function makeDb(options: { phase?: string | null; reviewRows?: Document[] } = {}) {
  const movies = {
    aggregate: vi.fn(() => cursor(movieDocs)),
    countDocuments: vi.fn().mockResolvedValue(movieDocs.length),
    distinct: vi.fn().mockResolvedValue(["Drama", "Action|Comedy", "Crime / Drama", "", 3]),
    find: vi.fn((filter: Document) => {
      const wanted: ObjectId[] | undefined = filter._id?.$in;
      return cursor(wanted ? movieDocs.filter((m) => wanted.some((id) => id.equals(m._id))) : movieDocs);
    }),
    findOne: vi.fn((filter: Document) =>
      Promise.resolve(movieDocs.find((m) => (m._id as ObjectId).equals(filter._id)) ?? null)
    )
  };
  const reviews = {
    aggregate: vi.fn((pipeline: Document[]) =>
      cursor(
        options.reviewRows ??
          // El pipeline de usuarios empieza con $project; el de estadísticas no.
          ("$project" in (pipeline[0] ?? {}) ? [{ _id: "usr_0001", name: "Ada Lovelace" }] : statsRows)
      )
    ),
    countDocuments: vi.fn().mockResolvedValue(0),
    find: vi.fn(() => ({
      sort: () => ({ skip: () => ({ limit: () => cursor([]) }) })
    }))
  };
  const systemStatus = {
    findOne: vi.fn().mockResolvedValue(
      options.phase === null ? null : { _id: "lifecycle", phase: options.phase ?? "READY" }
    )
  };
  const collections: Record<string, unknown> = { movies, reviews, system_status: systemStatus };
  const db = { collection: vi.fn((name: string) => collections[name]) } as unknown as Db;
  return { db, movies, reviews };
}

describe("catalog routes", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.unstubAllGlobals();
  });

  function build(options: Parameters<typeof makeDb>[0] = {}) {
    const mocks = makeDb(options);
    app = Fastify({ logger: false });
    registerMovieRoutes(app, mocks.db, vi.fn());
    registerGenreRoutes(app, mocks.db);
    registerUserRoutes(app, mocks.db);
    registerRecommendationRoutes(app, mocks.db, "http://recommender.test");
    return { app, ...mocks };
  }

  it("lists movies sorted by popularity by default, with IMDb and review stats", async () => {
    const { app, movies } = build();

    const response = await app.inject({ url: "/api/movies?limit=3" });

    expect(response.statusCode).toBe(200);
    const pipeline = movies.aggregate.mock.calls[0]?.[0] as Document[];
    expect(pipeline.find((stage) => "$sort" in stage)?.$sort).toMatchObject({ _votes: -1 });
    const [alpha, beta, gamma] = response.json().items;
    expect(alpha).toMatchObject({
      runtime: 90,
      rated: "PG",
      imdb: { rating: 7.1, votes: 100 },
      reviews: { count: 3, average: 3.33 }
    });
    expect(beta).toMatchObject({
      runtime: null,
      rated: null,
      imdb: { rating: null, votes: 50 },
      reviews: { count: 0, average: null }
    });
    expect(gamma.reviews).toEqual({ count: 1, average: 5 });
  });

  it("rejects unknown sort values", async () => {
    const { app } = build();
    const response = await app.inject({ url: "/api/movies?sort=random" });
    expect(response.statusCode).toBe(400);
  });

  it("sorts by community average, leaving unrated movies last", async () => {
    const { app } = build();

    const response = await app.inject({ url: "/api/movies?sort=community" });

    expect(response.statusCode).toBe(200);
    expect(response.json().items.map((movie: { title: string }) => movie.title)).toEqual([
      "Gamma",
      "Alpha",
      "Beta"
    ]);
  });

  it("adds review stats to the movie detail", async () => {
    const { app } = build({ reviewRows: [{ _id: ids.a.toHexString(), count: 3, average: 4 }] });

    const response = await app.inject({ url: `/api/movies/${ids.a.toHexString()}` });

    expect(response.statusCode).toBe(200);
    expect(response.json().movie.reviews).toEqual({ count: 3, average: 4 });
  });

  it("returns single genres, splitting unsanitized compound values", async () => {
    const { app } = build();
    const response = await app.inject({ url: "/api/genres" });
    expect(response.json()).toEqual({ items: ["Action", "Comedy", "Crime", "Drama"] });
  });

  it("returns users as { id, name } and searches by name", async () => {
    const { app } = build();

    const first = await app.inject({ url: "/api/users?limit=2" });
    expect(first.json().items).toEqual([
      { id: "usr_0001", name: "Ada Lovelace" },
      { id: "usr_0002", name: null }
    ]);

    const search = await app.inject({ url: "/api/users?search=lovelace" });
    expect(search.json().items).toEqual([{ id: "usr_0001", name: "Ada Lovelace" }]);
  });

  describe("recommendations", () => {
    it("answers 503 while the system is not READY, without calling the recommender", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const { app } = build({ phase: "INDEXING" });

      const response = await app.inject({ url: "/api/users/usr_0001/recommendations" });

      expect(response.statusCode).toBe(503);
      expect(response.json().error).toBe("recommender_not_ready");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("answers 503 when the recommender is unreachable or not ready", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
      const { app } = build();
      const down = await app.inject({ url: "/api/users/usr_0001/recommendations" });
      expect(down.statusCode).toBe(503);

      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
      const indexing = await app.inject({ url: `/api/movies/${ids.a.toHexString()}/similar` });
      expect(indexing.statusCode).toBe(503);
    });

    it("hydrates recommended ids in order, skipping duplicates and unknown movies", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        Response.json({
          items: [ids.c.toHexString(), { movieId: ids.a.toHexString() }, ids.c.toHexString(), "x"],
          personalized: false
        })
      );
      vi.stubGlobal("fetch", fetchMock);
      const { app } = build();

      const response = await app.inject({ url: "/api/users/usr_0001/recommendations?limit=5" });

      expect(response.statusCode).toBe(200);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
        "http://recommender.test/recommendations/usr_0001?limit=5"
      );
      const body = response.json();
      expect(body.personalized).toBe(false);
      expect(body.items.map((movie: { title: string }) => movie.title)).toEqual(["Gamma", "Alpha"]);
      expect(body.items[0].reviews).toEqual({ count: 1, average: 5 });
    });

    it("returns 404 for unknown users and movies", async () => {
      vi.stubGlobal("fetch", vi.fn());
      const { app } = build();
      expect((await app.inject({ url: "/api/users/usr_2001/recommendations" })).statusCode).toBe(404);
      expect((await app.inject({ url: "/api/movies/nope/similar" })).statusCode).toBe(404);
    });

    it("excludes the movie itself from its similar movies", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(Response.json({ items: [ids.a.toHexString(), ids.b.toHexString()] }))
      );
      const { app } = build();

      const response = await app.inject({ url: `/api/movies/${ids.a.toHexString()}/similar` });

      expect(response.json().items.map((movie: { title: string }) => movie.title)).toEqual(["Beta"]);
    });
  });
});
