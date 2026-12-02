const peliculas = db.getSiblingDB("peliculas-proyectos");

peliculas.movies.createIndex({ title: 1 });
peliculas.movies.createIndex({ genres: 1 });
peliculas.movies.createIndex({ year: 1 });

peliculas.reviews.createIndex(
    { userId: 1, movieId: 1 },
    {
        unique: true,
        name: "userId_1_movieId_1_unique",
        partialFilterExpression: {
            userId: { $exists: true },
            movieId: { $exists: true }
        }
    }
);

const indexes = {
    movies: peliculas.movies.getIndexes(),
    reviews: peliculas.reviews.getIndexes()
};

const requiredIndexes = [
    [indexes.movies, "title_1", false],
    [indexes.movies, "genres_1", false],
    [indexes.movies, "year_1", false],
    [indexes.reviews, "userId_1_movieId_1_unique", true]
];

for (const [collectionIndexes, name, unique] of requiredIndexes) {
    const index = collectionIndexes.find((candidate) => candidate.name === name);
    if (!index || Boolean(index.unique) !== unique) {
        throw new Error(`Falta el índice esperado o su opción unique es incorrecta: ${name}`);
    }
    print(`Índice verificado: ${name}${unique ? " (unique)" : ""}`);
}

function containsIxscan(plan) {
    if (!plan || typeof plan !== "object") {
        return false;
    }
    if (plan.stage === "IXSCAN") {
        return true;
    }
    return Object.values(plan).some((value) =>
        Array.isArray(value)
            ? value.some(containsIxscan)
            : containsIxscan(value)
    );
}

const explainChecks = [
    ["movies.title", peliculas.movies.find({ title: "A Fish Tale" }).hint("title_1")],
    ["movies.genres", peliculas.movies.find({ genres: "Drama" }).hint("genres_1")],
    ["movies.year", peliculas.movies.find({ year: 1994 }).hint("year_1")],
    [
        "reviews.userId_movieId",
        peliculas.reviews
            .find({ userId: "__index_check__", movieId: "__index_check__" })
            .hint("userId_1_movieId_1_unique")
    ]
];

for (const [label, cursor] of explainChecks) {
    const plan = cursor.explain("queryPlanner").queryPlanner.winningPlan;
    if (!containsIxscan(plan)) {
        throw new Error(`La consulta no usa IXSCAN para ${label}`);
    }
    print(`Consulta verificada con IXSCAN: ${label}`);
}
