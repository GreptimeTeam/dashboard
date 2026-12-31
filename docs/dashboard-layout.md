# Dashboard page layouts

Choose a layout by the primary task. The application shell owns the navigation and footer. Let its content area set the available height.

| Layout          | Use for                                                       | Reference                                     |
| --------------- | ------------------------------------------------------------- | --------------------------------------------- |
| Full-width      | One query or management list with a shared toolbar            | Logs Query, Traces Query, Flow                |
| Split workspace | Persistent resource navigation alongside an editor or results | Table Query, Metrics Query, Pipelines, Ingest |
| Multiple panels | Independent charts or signals that users compare              | Signals Explore, Visualization                |

## Page structure

- **Full-width** — Use `.query-layout.query-layout--stack.query-container` and `.gpt-page-header`. Group filters and counts in `.gpt-results-toolbar`. Place the grid in the remaining flex space with `.gpt-table-panel`. Keep scrolling inside the grid so the pager stays visible.
- **Split workspace** — Use `.gpt-page-sidebar` and the shared sidebar menu or tree. Keep primary actions beside the controls they affect. Allow secondary actions to wrap as the user resizes a pane. Let the editor fill the space below the toolbar.
- **Multiple panels** — Use one shared header and filter region. Group each independent visualization with its own title and controls. Keep grouping separate from background, radius and shadow styles so panels can also be separated by lines.

## Workspace backgrounds

- Use `--gpt-bg-panel` for continuous work areas, including empty results. Apply `.gpt-query-workspace` to the content pane in Table Query and Metrics Query. Keep the app background for gaps between independent panels.
- Keep query controls, filters, editor actions, pagination and secondary result controls white. Separate adjacent rows with one default border.
- Use `.gpt-results-toolbar--navigation` for result view switches. In Table Query, the tabs and view switch share a continuous `--gpt-bg-surface` background. In Metrics Query, tint the view switch and keep the time controls white.
- Keep the Logs and Traces results bars white. The divider band above each bar already separates the results from the chart.
- Reserve `--gpt-table-head-bg` for column headers. Keep existing resize handles and divider bands between independent sections.

## Surfaces, strokes and elevation

- Use one 1px line for rows that belong to the same surface (headers, toolbars, grid rows). Use the 6px `.gpt-divider-band` only between independent result regions such as a chart and the result table. Do not pair a band with a border, and do not put a border on both sides of adjacent regions.
- Page headers and toolbars share the 16px horizontal inset and 8px vertical inset. Sidebar chrome uses the 12px inset; inside `.gpt-table-sidebar-header` the label column has a 92px minimum and grows for longer localized counts, its chip text starts on the same line as the sidebar title, and the control takes the remaining width. Keep the 4px label-to-control gap. Table Query and Metrics Query default their sidebar to 260px so a full database name and a 5-digit table count both fit.
- The radius scale is token-driven: `--gpt-radius-xs` (2px) for badges and indicators, `--gpt-radius-sm` (4px) for controls and menus, `--gpt-radius-md` (8px) for cards and popovers, `--gpt-radius-lg` (12px) for dialogs. Full-bleed workspace panes, split panes and result tables stay square.
- Elevation is reserved for layers that float over content: dropdowns, popovers, dialogs, drawers and controls drawn over a chart or map. Fixed regions — including the main navigation sider and a split-pane sider — use their 1px border with no shadow. Content views such as query results and the explain raw JSON view use their border only.
- When a heading row carries both pickers and display options, let the row wrap as whole controls. Never squeeze a checkbox label into several lines to keep the row on one line; the wrapped row keeps the default 8px row gap.

## Controls and icons

| Context                            | Height | Input and Select font | Horizontal padding per side |
| ---------------------------------- | ------ | --------------------- | --------------------------- |
| Compact filters (small)            | 26px   | 14px                  | 8px                         |
| Regular forms (medium)             | 32px   | 14px                  | 12px                        |
| Table and Metrics resource sidebar | 30px   | 12px                  | 12px                        |

- Keep Arco's input line height and vertical padding together. Changing the font size alone can change the rendered height. Allow multi-select fields to grow for extra rows.
- Use 26px buttons for row actions and 32px buttons for page actions. Keep both at 12px/600 with 12px and 15px horizontal padding respectively. Leave 8px between a medium button's icon and text.
- Center standalone toolbar icons in square buttons with zero padding (14px icon in 26px, 16px in 32px). Keep split-button arrows independently sized. Preserve compact pagination and narrow toolbar overrides.
- Use 12px search icons, 14px sidebar refresh and footer icons, 16px view switches and 18px main navigation icons. Check the visible artwork for excess SVG whitespace before resizing existing icons.

## Shared states

- Align resource sidebar titles and single-line query toolbars at 49px including the divider. Let the toolbar expand for multiline queries or wrapped controls.
- Use neutral hover and tinted selection for menus. In button radio groups, show the selected mode with white text on `--gpt-main-dark`. Keep keyboard focus visible.
- Use `--gpt-text-label` for labels and `--gpt-placeholder-color` for hints. Use `--gpt-link-color` for links and keep timestamp styling specific to time values.
- Use `ResultState` for loading, empty or error messages. Distinguish an empty list from a filter with no matches.

## Review

Check 1440 × 900 and 1024 × 720 with expanded navigation. Try a full page, the final page, a single match and no matches. Check the longest localized labels, an open drawer, and hovering over an unselected item while another remains selected.

The layout regression tests are in `tests/e2e/specs/workspace-layout.spec.ts`.
