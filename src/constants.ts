import pluginJson from './plugin.json';

export const PLUGIN_BASE_URL = `/a/${pluginJson.id}`;

export enum ROUTES {
  Usage = 'usage',
  AlertReport = 'alert-report',
  Savings = 'savings-and-risks',
}

/** Paths of earlier versions, sent on to the page that replaced them. */
export const OLD_ROUTES: Record<string, ROUTES> = {
  cardinality: ROUTES.Usage,
};
