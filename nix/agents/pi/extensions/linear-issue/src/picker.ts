import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  fuzzyFilter,
  Input,
  SelectList,
  truncateToWidth,
  visibleWidth,
  type SelectItem,
} from "@earendil-works/pi-tui";
import {
  displayText,
  parseIssueReference,
  type IssueSuggestion,
} from "./linear.ts";

export type PickerResult =
  | { type: "issue"; value: string }
  | { type: "login"; query: string }
  | undefined;

function suggestionItems(
  issues: IssueSuggestion[],
  query: string,
): SelectItem[] {
  const matches = fuzzyFilter(
    issues,
    query,
    (issue) => `${issue.identifier} ${issue.title}`,
  )
    .slice(0, 8)
    .map((issue) => {
      const createdAt = issue.createdAt ? new Date(issue.createdAt) : undefined;
      return {
        value: issue.identifier,
        identifier: displayText(issue.identifier),
        date:
          createdAt && !Number.isNaN(createdAt.getTime())
            ? createdAt.toISOString().slice(0, 10)
            : undefined,
        title: displayText(issue.title),
      };
    });
  const identifierWidth = Math.max(
    12,
    ...matches.map((issue) => visibleWidth(issue.identifier)),
  );
  const hasDates = matches.some((issue) => issue.date);
  return matches.map((issue) => {
    const columns = [
      truncateToWidth(issue.identifier, identifierWidth, "", true),
    ];
    if (hasDates) columns.push(issue.date ?? " ".repeat(10));
    columns.push(issue.title);
    return { value: issue.value, label: columns.join("  ") };
  });
}

export async function pickIssue(
  ctx: ExtensionContext,
  options: {
    suggest: (query: string) => Promise<IssueSuggestion[]>;
    isAuthError: (error: unknown) => boolean;
    initialQuery?: string;
  },
): Promise<PickerResult> {
  return ctx.ui.custom<PickerResult>(
    (tui, theme, keybindings, done) => {
      const input = new Input({
        placeholder: "Search issues or enter an ID or URL",
        placeholderStyle: (text) => theme.fg("muted", text),
      });
      input.setValue(options.initialQuery ?? "");
      input.handleInput("\x1b[F");
      const listTheme = {
        selectedPrefix: (text: string) => theme.fg("accent", text),
        selectedText: (text: string) => theme.fg("accent", theme.bold(text)),
        description: (text: string) => theme.fg("muted", text),
        scrollInfo: (text: string) => theme.fg("muted", text),
        noMatch: (text: string) => theme.fg("muted", text),
      };
      const maxVisible = () => {
        const rows = tui.terminal?.rows ?? 24;
        return Math.max(1, Math.min(8, rows - (rows < 17 ? 9 : 12)));
      };
      let cache: IssueSuggestion[] = [];
      let listRows = maxVisible();
      let list = new SelectList([], listRows, listTheme);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let revision = 0;
      let closed = false;
      let loading = true;
      let error = false;
      let navigated = false;
      let renderedWidth = Infinity;
      const suggestionsVisible = () =>
        (tui.terminal?.rows ?? 24) >= 4 &&
        (tui.terminal?.columns ?? Infinity) >= 7 &&
        renderedWidth >= 5;
      const hint = () => {
        const keys = (action: "up" | "down" | "confirm" | "cancel") =>
          keybindings.getKeys(`tui.select.${action}`).join("/") || "—";
        return `${keys("up")}/${keys("down")} move · ${keys("confirm")} select · ${keys("cancel")} cancel`;
      };
      const selectedIssueVisible = () => {
        const selected = list.getSelectedItem();
        if (!selected || !suggestionsVisible()) return false;
        const padding = (tui.terminal?.rows ?? 24) < 10 ? 4 : 8;
        return (
          visibleWidth(displayText(selected.value)) <= renderedWidth - padding
        );
      };

      const refresh = () => {
        const selected = navigated ? list.getSelectedItem()?.value : undefined;
        listRows = maxVisible();
        const items = suggestionItems(cache, input.getValue());
        list = new SelectList(items, listRows, listTheme);
        if (selected) {
          const index = items.findIndex(
            (item) => item.value.toLowerCase() === selected.toLowerCase(),
          );
          if (index >= 0) list.setSelectedIndex(index);
          else navigated = false;
        }
      };
      const close = (result: PickerResult) => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        done(result);
      };
      const search = async (query: string, requestRevision: number) => {
        try {
          const results = await options.suggest(query);
          const lateRecent =
            query === "" && requestRevision === 0 && revision !== 0;
          if (closed || (revision !== requestRevision && !lateRecent)) return;
          const merged = new Map(
            cache.map((issue) => [issue.identifier.toLowerCase(), issue]),
          );
          for (const issue of results) {
            const key = issue.identifier.toLowerCase();
            if (!lateRecent || !merged.has(key)) merged.set(key, issue);
          }
          cache = [...merged.values()];
          if (!lateRecent) {
            loading = timer !== undefined;
            error = false;
          }
          refresh();
          tui.requestRender();
        } catch (cause) {
          const awaitingFirstCharacter =
            query === "" &&
            requestRevision === 0 &&
            input.getValue().trim().length < 2;
          if (
            closed ||
            (revision !== requestRevision && !awaitingFirstCharacter)
          )
            return;
          if (options.isAuthError(cause)) {
            close({ type: "login", query: input.getValue() });
            return;
          }
          loading = false;
          error = true;
          tui.requestRender();
        }
      };
      const changed = () => {
        revision++;
        navigated = false;
        clearTimeout(timer);
        timer = undefined;
        error = false;
        const query = input.getValue();
        loading = query.trim().length >= 2;
        refresh();
        if (loading) {
          const currentRevision = revision;
          timer = setTimeout(() => {
            timer = undefined;
            void search(query, currentRevision);
          }, 300);
        }
        tui.requestRender();
      };
      const initialRevision = revision;
      void search("", initialRevision);
      if (input.getValue().trim().length >= 2) {
        timer = setTimeout(() => {
          timer = undefined;
          revision++;
          loading = true;
          tui.requestRender();
          void search(input.getValue(), revision);
        }, 300);
      }

      return {
        get focused() {
          return input.focused;
        },
        set focused(value: boolean) {
          input.focused = value;
        },
        render(width: number) {
          renderedWidth = width;
          if (maxVisible() !== listRows) refresh();
          if (width < 5) return input.render(width);
          const rows = tui.terminal?.rows ?? 24;
          const inner = width - 4;
          const compact = rows < 17;
          const border = (text: string) => theme.fg("borderAccent", text);
          const row = (text = "") =>
            `${border("│")} ${truncateToWidth(text, inner, "", true)} ${border("│")}`;
          const hasSelection = !!list.getSelectedItem();
          let status = "";
          if (loading) status = "Loading issues…";
          else if (error)
            status = "Could not load issues. Enter an identifier or URL.";
          else if (!hasSelection)
            status = "No matching issues. Enter an ID or URL.";

          if (rows < 10) {
            const available = Math.max(1, rows - 2);
            const lines = input.render(width);
            if (lines.length < available && hasSelection)
              lines.push(list.render(width)[0]);
            if (lines.length < available && status)
              lines.push(
                theme.fg(
                  error ? "error" : "muted",
                  truncateToWidth(status, width, ""),
                ),
              );
            if (lines.length < available)
              lines.push(theme.fg("muted", truncateToWidth(hint(), width, "")));
            return lines;
          }

          const contents = [
            theme.fg("accent", theme.bold("Select a Linear issue")),
          ];
          if (!compact)
            contents.push(
              theme.fg("muted", "Link this session to an issue."),
              "",
            );
          contents.push(...input.render(inner));
          if (hasSelection) contents.push(...list.render(inner));
          else contents.push("");
          if (!compact) contents.push("");
          contents.push(
            theme.fg(error ? "error" : "muted", status),
            theme.fg("muted", hint()),
          );
          return [
            border(`╭${"─".repeat(width - 2)}╮`),
            ...contents.map(row),
            border(`╰${"─".repeat(width - 2)}╯`),
          ];
        },
        handleInput(data: string) {
          if (closed) return;
          if (keybindings.matches(data, "tui.select.cancel")) {
            close(undefined);
          } else if (
            keybindings.matches(data, "tui.select.up") ||
            keybindings.matches(data, "tui.select.down")
          ) {
            if (suggestionsVisible() && list.getSelectedItem()) {
              list.handleInput(data);
              navigated = true;
            }
            tui.requestRender();
          } else if (keybindings.matches(data, "tui.select.confirm")) {
            const selected = selectedIssueVisible()
              ? list.getSelectedItem()
              : undefined;
            const value = input.getValue().trim();
            const reference = parseIssueReference(value);
            if (reference && !navigated) close({ type: "issue", value });
            else if (selected) close({ type: "issue", value: selected.value });
            else if (reference) close({ type: "issue", value });
          } else {
            const previous = input.getValue();
            input.handleInput(data);
            const safe = input.getValue().replace(/[\x00-\x1f\x7f-\x9f]/g, "");
            if (safe !== input.getValue()) input.setValue(safe);
            if (input.getValue() !== previous) changed();
            else tui.requestRender();
          }
        },
        invalidate() {
          input.invalidate();
          list.invalidate();
        },
        dispose() {
          closed = true;
          clearTimeout(timer);
        },
      };
    },
    {
      overlay: true,
      overlayOptions: { anchor: "center", width: 84, margin: 1 },
    },
  );
}
