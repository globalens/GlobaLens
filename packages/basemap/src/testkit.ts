// Used by the tests only (not exported by the package).
//
// A small evaluator for the part of MapLibre's expression language the style's filters use, so
// the tests can say which example features each layer would draw. It throws on any operator it
// does not know: a new kind of filter needs the evaluator taught first, and a test then holds it.

export interface ExampleFeature {
  geometry: "Point" | "LineString" | "MultiLineString" | "Polygon" | "MultiPolygon";
  properties: Record<string, string | number | boolean>;
}

type Value = string | number | boolean | null | Value[];

export function evaluate(expression: unknown, feature: ExampleFeature): Value {
  if (!Array.isArray(expression)) {
    if (expression === null || ["string", "number", "boolean"].includes(typeof expression)) {
      return expression as Value;
    }
    throw new Error(`not an expression: ${JSON.stringify(expression)}`);
  }
  const [op, ...args] = expression as [unknown, ...unknown[]];
  const value = (index: number): Value => evaluate(args[index], feature);
  switch (op) {
    case "literal":
      return args[0] as Value;
    case "get": {
      const key = value(0);
      if (typeof key !== "string") throw new Error("get needs a property name");
      return feature.properties[key] ?? null;
    }
    case "has": {
      const key = value(0);
      return typeof key === "string" && key in feature.properties;
    }
    case "geometry-type":
      return feature.geometry;
    case "==":
      return value(0) === value(1);
    case "!=":
      return value(0) !== value(1);
    case "!":
      return value(0) !== true;
    case "all":
      return args.every((_arg, index) => value(index) === true);
    case "any":
      return args.some((_arg, index) => value(index) === true);
    case "in": {
      const haystack = value(1);
      if (!Array.isArray(haystack)) throw new Error("in needs a literal array");
      return haystack.includes(value(0));
    }
    default:
      throw new Error(`the test evaluator does not know ${JSON.stringify(op)}`);
  }
}

/** Whether a layer with this filter draws the feature. MapLibre draws everything without one. */
export function passes(filter: unknown, feature: ExampleFeature): boolean {
  return filter === undefined || evaluate(filter, feature) === true;
}
