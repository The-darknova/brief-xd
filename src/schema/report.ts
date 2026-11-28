import { z } from "zod";

export const StatusSchema = z.enum(["good", "warn", "bad", "neutral", "info"]);
export type Status = z.infer<typeof StatusSchema>;

export const KpiItemSchema = z.object({
  id: z.string().optional(),
  label: z.string().min(1),
  value: z.union([z.string(), z.number()]),
  unit: z.string().optional(),
  delta: z.string().optional(),
  trend: z.enum(["up", "down", "flat"]).optional(),
  status: StatusSchema.optional().default("neutral"),
  sparkline: z.array(z.number()).optional(),
  note: z.string().optional(),
});
export type KpiItem = z.infer<typeof KpiItemSchema>;

export const KpisBlockSchema = z.object({
  type: z.literal("kpis"),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  items: z.array(KpiItemSchema).min(1),
});
export type KpisBlock = z.infer<typeof KpisBlockSchema>;

export const ColumnDefSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z
    .enum(["text", "number", "badge", "date", "link", "code", "percent"])
    .optional()
    .default("text"),
  sortable: z.boolean().optional().default(true),
  filterable: z.boolean().optional().default(false),
  align: z.enum(["left", "center", "right"]).optional(),
  hidden: z.boolean().optional().default(false),
});
export type ColumnDef = z.infer<typeof ColumnDefSchema>;

export const TableBlockSchema = z.object({
  type: z.literal("table"),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  columns: z.array(ColumnDefSchema).min(1),
  rows: z.array(z.record(z.string(), z.unknown())),
  pageSize: z.number().int().min(1).max(500).optional().default(15),
  searchable: z.boolean().optional().default(true),
  exportable: z.boolean().optional().default(true),
  defaultSort: z
    .object({
      key: z.string(),
      dir: z.enum(["asc", "desc"]).optional().default("asc"),
    })
    .optional(),
});
export type TableBlock = z.infer<typeof TableBlockSchema>;

export const MatrixCellSchema = z.object({
  row: z.string(),
  col: z.string(),
  value: z.union([z.string(), z.number()]),
  score: z.number().optional(),
  status: StatusSchema.optional(),
  label: z.string().optional(),
  detail: z.string().optional(),
  evidence: z.string().optional(),
});
export type MatrixCell = z.infer<typeof MatrixCellSchema>;

export const MatrixBlockSchema = z.object({
  type: z.literal("matrix"),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  variant: z.enum(["heatmap", "comparison", "scorecard"]).default("heatmap"),
  rows: z.array(z.string()).min(1),
  cols: z.array(z.string()).min(1),
  cells: z.array(MatrixCellSchema),
});
export type MatrixBlock = z.infer<typeof MatrixBlockSchema>;

export const ChartDataPointSchema = z.union([
  z.number(),
  z.object({
    name: z.string().optional(),
    value: z.union([
      z.number(),
      z.tuple([z.union([z.number(), z.string()]), z.number()]),
    ]),
    detail: z.string().optional(),
  }),
]);

export const ChartSeriesSchema = z.object({
  name: z.string(),
  data: z.array(ChartDataPointSchema),
  color: z.string().optional(),
});

export const ChartBlockSchema = z.object({
  type: z.literal("chart"),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  chartType: z.enum(["bar", "line", "area", "scatter", "pie", "donut"]),
  height: z.number().int().min(180).max(900).optional().default(340),
  xAxis: z
    .object({
      label: z.string().optional(),
      categories: z.array(z.string()).optional(),
    })
    .optional(),
  yAxis: z
    .object({
      label: z.string().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      unit: z.string().optional(),
    })
    .optional(),
  stacked: z.boolean().optional().default(false),
  series: z.array(ChartSeriesSchema).min(1),
});
export type ChartBlock = z.infer<typeof ChartBlockSchema>;

export const GraphNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  category: z.string().optional(),
  status: StatusSchema.optional().default("neutral"),
  value: z.number().optional(),
  detail: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});
export type GraphNode = z.infer<typeof GraphNodeSchema>;

export const GraphEdgeSchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
  label: z.string().optional(),
  weight: z.number().optional(),
  status: StatusSchema.optional().default("neutral"),
  directed: z.boolean().optional().default(true),
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const GraphBlockSchema = z.object({
  type: z.literal("graph"),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  layout: z.enum(["force", "dag", "circular"]).optional().default("force"),
  height: z.number().int().min(240).max(1000).optional().default(420),
  nodes: z.array(GraphNodeSchema).min(1),
  edges: z.array(GraphEdgeSchema),
});
export type GraphBlock = z.infer<typeof GraphBlockSchema>;

export const EvidenceItemSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1),
  kind: z
    .enum(["log", "code", "diff", "json", "citation", "text"])
    .optional()
    .default("text"),
  language: z.string().optional(),
  source: z.string().optional(),
  content: z.string(),
  collapsed: z.boolean().optional().default(true),
  badge: z.string().optional(),
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

export const EvidenceBlockSchema = z.object({
  type: z.literal("evidence"),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  items: z.array(EvidenceItemSchema).min(1),
});
export type EvidenceBlock = z.infer<typeof EvidenceBlockSchema>;

export const ProseBlockSchema = z.object({
  type: z.literal("prose"),
  id: z.string().optional(),
  title: z.string().optional(),
  content: z.string().min(1),
  callout: z.enum(["info", "warn", "danger", "success"]).optional(),
});
export type ProseBlock = z.infer<typeof ProseBlockSchema>;

export const BlockSchema = z.discriminatedUnion("type", [
  KpisBlockSchema,
  TableBlockSchema,
  MatrixBlockSchema,
  ChartBlockSchema,
  GraphBlockSchema,
  EvidenceBlockSchema,
  ProseBlockSchema,
]);
export type Block = z.infer<typeof BlockSchema>;

export const SectionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  tab: z.string().optional(),
  blocks: z.array(BlockSchema).min(1),
});
export type Section = z.infer<typeof SectionSchema>;

export const ReportMetadataSchema = z.object({
  author: z.string().optional(),
  date: z.string().optional(),
  tags: z.array(z.string()).optional(),
  status: z.string().optional(),
  scope: z.string().optional(),
  environment: z.string().optional(),
});

export const ReportSpecSchema = z.object({
  version: z.string().optional().default("1"),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  summary: z.string().optional(),
  theme: z.enum(["auto", "light", "dark"]).optional().default("auto"),
  metadata: ReportMetadataSchema.optional(),
  kpis: z.array(KpiItemSchema).optional(),
  sections: z.array(SectionSchema).min(1),
});
export type ReportSpec = z.infer<typeof ReportSpecSchema>;
