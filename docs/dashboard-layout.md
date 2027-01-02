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

## Spacing and alignment

- Align page headers, toolbars and the first table column on a 16px inset. Use 12px inside compact sidebar sections and cards, and 20px horizontally in standard dialogs.
- Leave 8px between related controls, 12px between groups and 16px between sections within a form. Let the container own the gap. Remove the default form item bottom margin inside padded toolbar rows, including Pipeline Name and Version. Keep normal form spacing elsewhere.
- A standard single-line header or toolbar has 8px vertical padding around 32px controls. Use 48px without a border or `--gpt-size-region-bar` (49px) including the bottom border. Align adjacent pane headers. Pipeline uses 6px vertical padding around its 36px title and description.
- Let controls wrap as whole units with an 8px row gap. Allow headers to grow for longer content without clipping text or splitting checkbox labels.

## Surfaces, strokes and elevation

- Use a single 1px line along shared edges. Headers, tabs and toolbars own their bottom border, sidebars own the right border and pagers own the top border. Use `--gpt-border-subtle` (5% opacity) for light internal lines, `--gpt-border-default` (9%) between regions and `--gpt-border-strong` (15%) for boundaries that need more contrast.
- Keep the grid frame intact so the header has matching top and bottom strokes. Mark the grid or table section with `.gpt-grid-after-toolbar`. When bordered regions touch, overlap their edges with `margin-top: -1px` on the outer layout item. Skip the overlap for charts, intervening notices and legends.
- The later region must paint an opaque background underneath its border. For a bottom pager, isolate the grid layers so the pager covers the grid edge. Check that translucent strokes do not darken and the top edge is visible outside the scroller.
- Use one 6px `.gpt-divider-band` between independent regions. Render a conditional section and its leading band together so hiding the chart leaves one band above the results. Use an 8px draggable splitter with a grip for resizable regions. Avoid stacking bands, splitters and borders at the same edge.
- Keep full-bleed workspace panes, split panes and result tables square. Apply `.gpt-workspace-pane` to an Arco card that fills a workspace edge to edge. Use `--gpt-radius-xs` (2px) for badges and indicators, `--gpt-radius-sm` (4px) for controls, menus and framed editors, `--gpt-radius-md` (8px) for standalone content cards and popovers, and `--gpt-radius-lg` (12px) for dialogs.
- Use `--gpt-radius-sm` (4px) for Signals Explore data cards and chart panels across Metrics, Logs and Traces. Keep the same radius for loading, empty and error states. The surrounding full-width workspace stays square.
- Use borders for fixed navigation, sidebars and content panels. Reserve shadows for floating menus, popovers, dialogs, drawers, chart overlays and small resize grips.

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
