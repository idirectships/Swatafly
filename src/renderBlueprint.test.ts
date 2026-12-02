import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type BlueprintService = Record<string, unknown>;

function isBlueprintService(value: unknown): value is BlueprintService {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function staticServicesWithInstancePlans(source: string): BlueprintService[] {
  const document: unknown = parse(source);
  if (!isBlueprintService(document) || !Array.isArray(document.services)) return [];

  return document.services.filter(
    (service): service is BlueprintService =>
      isBlueprintService(service) && service.runtime === 'static' && Object.hasOwn(service, 'plan'),
  );
}

describe('Render Blueprint static-site contract', () => {
  it('does not assign an instance plan to any tracked static site', () => {
    const blueprintPath = fileURLToPath(new URL('../render.yaml', import.meta.url));
    const blueprint = readFileSync(blueprintPath, 'utf8');

    expect(staticServicesWithInstancePlans(blueprint)).toEqual([]);
  });

  it('accepts valid nested static services without plans and non-static services with plans', () => {
    const blueprint = `services:
  - type: web
    runtime: static
    headers:
      - path: /*
        name: X-Frame-Options
        value: SAMEORIGIN
    routes:
      - type: rewrite
        source: /*
        destination: /index.html
  - type: web
    runtime: node
    plan: free
`;

    expect(staticServicesWithInstancePlans(blueprint)).toEqual([]);
  });

  it('detects static plans before and after nested route and header arrays', () => {
    const blueprint = `services:
  - plan: free
    type: web
    runtime: static
    name: plan-before-nesting
    routes:
      - type: rewrite
        source: /*
        destination: /index.html
  - type: web
    runtime: static
    name: plan-after-routes
    routes:
      - type: rewrite
        source: /*
        destination: /index.html
    plan: free
  - type: web
    runtime: static
    name: plan-after-headers
    headers:
      - path: /*
        name: X-Frame-Options
        value: SAMEORIGIN
    plan: free
`;

    expect(staticServicesWithInstancePlans(blueprint).map((service) => service.name)).toEqual([
      'plan-before-nesting',
      'plan-after-routes',
      'plan-after-headers',
    ]);
  });
});
