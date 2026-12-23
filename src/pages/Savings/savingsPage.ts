import { EmbeddedScene, SceneAppPage, SceneFlexItem, SceneFlexLayout, SceneReactObject } from '@grafana/scenes';
import { SavingsView } from './SavingsView';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

const makePage = (routePath: string) =>
  new SceneAppPage({
    title: 'Savings and risks',
    url: prefixRoute(ROUTES.Savings),
    routePath,
    subTitle: 'Which Kubernetes servers you could do without, and which programs may run out of memory.',
    getScene: () =>
      new EmbeddedScene({
        body: new SceneFlexLayout({
          children: [new SceneFlexItem({ body: new SceneReactObject({ component: SavingsView }) })],
        }),
      }),
  });

export const savingsPage = makePage(ROUTES.Savings);

/** The same page where Grafana mounts it at its own address, not the app's; see AppRoutes. */
export const savingsAlone = makePage('');
