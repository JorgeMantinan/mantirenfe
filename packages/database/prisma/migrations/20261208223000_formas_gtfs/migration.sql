-- CreateTable
CREATE TABLE "Forma" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "puntos" JSONB NOT NULL,

    CONSTRAINT "Forma_pkey" PRIMARY KEY ("id")
);
