-- Fuentes: autenticaciones (AuthRoute) y enlace opcional desde Operation.

CREATE TYPE "OperationTestStatus" AS ENUM ('UNTESTED', 'PASSED', 'FAILED');
CREATE TYPE "AuthBodyFormat" AS ENUM ('JSON', 'FORM');

CREATE TABLE "AuthRoute" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "integrationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "httpMethod" "HttpMethod" NOT NULL DEFAULT 'POST',
    "path" TEXT NOT NULL,
    "bodyFormat" "AuthBodyFormat" NOT NULL DEFAULT 'JSON',
    "staticFields" JSONB NOT NULL,
    "credentialsCiphertext" TEXT,
    "tokenPath" TEXT NOT NULL,
    "expiresInPath" TEXT,
    "ttlSeconds" INTEGER NOT NULL DEFAULT 300,
    "tokenHeader" TEXT NOT NULL DEFAULT 'Authorization',
    "tokenPrefix" TEXT NOT NULL DEFAULT 'Bearer ',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "testStatus" "OperationTestStatus" NOT NULL DEFAULT 'UNTESTED',
    "lastTestedAt" TIMESTAMP(3),
    "lastTestError" TEXT,
    "lastTestStatusCode" INTEGER,
    "lastTestDurationMs" INTEGER,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthRoute_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuthRoute_organizationId_integrationId_idx" ON "AuthRoute"("organizationId", "integrationId");
CREATE UNIQUE INDEX "AuthRoute_id_organizationId_key" ON "AuthRoute"("id", "organizationId");
CREATE UNIQUE INDEX "AuthRoute_organizationId_name_key" ON "AuthRoute"("organizationId", "name");

ALTER TABLE "AuthRoute" ADD CONSTRAINT "AuthRoute_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuthRoute" ADD CONSTRAINT "AuthRoute_integrationId_organizationId_fkey" FOREIGN KEY ("integrationId", "organizationId") REFERENCES "Integration"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Operation" ADD COLUMN "requiresAuth" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Operation" ADD COLUMN "authRouteId" UUID;
ALTER TABLE "Operation" ADD COLUMN "readOnlyDeclared" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Operation" ADD COLUMN "staticBody" JSONB;

CREATE INDEX "Operation_authRouteId_idx" ON "Operation"("authRouteId");

ALTER TABLE "Operation" ADD CONSTRAINT "Operation_authRouteId_organizationId_fkey" FOREIGN KEY ("authRouteId", "organizationId") REFERENCES "AuthRoute"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "AuthRoute" ADD CONSTRAINT "AuthRoute_method_get_or_post"
  CHECK ("httpMethod" IN ('GET', 'POST'));
