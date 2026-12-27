import type { SiteContext, SitePlugin } from "./types";

/**
 * Ordered collection of site plugins.
 *
 * Plugins are tried in registration order: the first one that claims the page
 * and reads it wins. Fallback plugins run last, so a site-specific plugin
 * always takes precedence over the generic HTML scraper. Blocked plugins never
 * read anything — they only explain why a site cannot be supported.
 */
export class SiteRegistry {
  private readonly plugins: SitePlugin[] = [];

  register(plugin: SitePlugin): this {
    if (this.plugins.some((p) => p.id === plugin.id)) {
      throw new Error(`A site plugin with id "${plugin.id}" is already registered.`);
    }
    this.plugins.push(plugin);
    return this;
  }

  list(): readonly SitePlugin[] {
    return this.plugins;
  }

  /**
   * The plugin that claims the page, if any. Matching stops at the first hit:
   * `matches()` may parse the whole document, so the losers are never asked.
   */
  owner(context: SiteContext): SitePlugin | undefined {
    for (const plugin of this.plugins) {
      if (plugin.fallback || plugin.blocked) continue;
      if (plugin.matches(context)) return plugin;
    }
    return undefined;
  }

  /** Plugins that know the page cannot be read. */
  blocked(context: SiteContext): SitePlugin[] {
    return this.plugins.filter((plugin) => plugin.blocked && plugin.matches(context));
  }

  /**
   * Reads the page with the first plugin that can handle it. Falls back to the
   * generic scraper when no site plugin claims the page.
   */
  async resolve(
    context: SiteContext,
  ): Promise<{ plugin: SitePlugin; chapter: NonNullable<Awaited<ReturnType<SitePlugin["resolve"]>>> } | null> {
    const owner = this.owner(context);
    const candidates = owner ? [owner] : this.plugins.filter((plugin) => plugin.fallback);
    for (const plugin of candidates) {
      const chapter = await plugin.resolve(context);
      if (chapter) return { plugin, chapter };
    }
    return null;
  }

  /**
   * Explanation from a blocked site or from the plugin that owns the page but
   * could not read it.
   */
  explain(context: SiteContext, owner?: SitePlugin): string | undefined {
    const ownerPlugin = owner ?? this.owner(context);
    const candidates = ownerPlugin ? [ownerPlugin] : [];
    for (const plugin of [...this.blocked(context), ...candidates]) {
      const message = plugin.explain?.(context);
      if (message) return message;
    }
    return undefined;
  }
}
