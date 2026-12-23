import { assertEquals, assertStringIncludes } from '@std/assert';
import { generateDrizzleServiceRepository } from '../../../../src/kernel/templates/drizzle/generate-drizzle-service.ts';

const routerTemplate = await Deno.readTextFile(
  new URL('../../../../src/kernel/assets/service/routers/v1.ts.template', import.meta.url),
);
const contractTemplate = await Deno.readTextFile(
  new URL('../../../../src/kernel/assets/service/contract.ts.template', import.meta.url),
);
const contractPrimitives = await Deno.readTextFile(
  new URL(
    '../../../../../contracts/src/application/contract-primitives.ts',
    import.meta.url,
  ),
);

Deno.test('persistent router maps all missing by-id operations to defined NOT_FOUND', () => {
  assertStringIncludes(routerTemplate, "import { notFound } from '@netscript/contracts';");
  assertStringIncludes(
    routerTemplate,
    'getById.handler(async ({ input, errors })',
  );
  assertStringIncludes(routerTemplate, 'resourceId: input.id');
  assertEquals(routerTemplate.match(/notFound\(\{/g)?.length, 3);
  assertEquals(
    routerTemplate.includes('throw new Error(`{{modelName}} ${input.id} not found`)'),
    false,
  );
});

Deno.test('persistent Drizzle repository returns null on absent rows without swallowing DB errors', () => {
  for (const dbEngine of ['postgres', 'sqlite', 'turso', 'mysql', 'mssql'] as const) {
    const repository = generateDrizzleServiceRepository({
      serviceName: 'users',
      entityName: 'user',
      modelName: 'User',
      servicePort: 3001,
      dbEngine,
    });
    assertStringIncludes(repository, 'return row ? toDtoRow(row) : null;');
    assertEquals(repository.includes('P2025'), false);
  }
});

Deno.test('generated CRUD contract retains the common 404 OpenAPI projection', () => {
  assertStringIncludes(
    contractTemplate,
    "import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';",
  );
  assertStringIncludes(contractTemplate, 'createCrudContract({');
  assertStringIncludes(contractPrimitives, 'NOT_FOUND: {');
  assertStringIncludes(contractPrimitives, 'status: 404');
});
