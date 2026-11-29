import type * as THREE from 'three';
import type { PanelArrangement } from '../../contracts';
import { actionData } from '../panel-actions';
import { ARMED_STYLE, CONFIRM_LABELS, createLabelButton, setModifierVisual } from '../panel-ui';
import type { PanelModule, SceneContext } from '../scene-context';

export const arrangePanel: PanelModule = {
  title: () => 'Arrange terminals',
  build(root: THREE.Group, ctx: SceneContext): void {
    const status = createLabelButton(
      ctx.panels.size
        ? `${ctx.panels.size} terminals · keep sizes and input target`
        : 'Open terminals first',
      1.5,
      0.1,
      actionData({ type: 'noop' }),
    );
    status.position.y = 0.36;
    root.add(status);
    if (ctx.panels.size) {
      const patterns: Array<[string, PanelArrangement]> = [
        ['Row', 'row'],
        ['Grid', 'grid'],
        ['Arc', 'arc'],
        ['Sphere', 'sphere'],
      ];
      patterns.forEach(([label, pattern], index) => {
        const button = createLabelButton(
          label,
          0.65,
          0.14,
          actionData({ type: 'arrange', pattern }),
        );
        button.position.set(index % 2 ? 0.38 : -0.38, 0.16 - Math.floor(index / 2) * 0.2, 0);
        setModifierVisual(button, ctx.mutableState.arrangement === pattern, ctx.accent.hex);
        root.add(button);
      });
      for (const [label, direction] of [
        ['Closer', -1],
        ['Farther', 1],
      ] as const) {
        const button = createLabelButton(
          label,
          0.65,
          0.11,
          actionData({ type: 'layoutDepth', direction }),
        );
        button.position.set(direction < 0 ? -0.38 : 0.38, -0.28, 0);
        root.add(button);
      }
      const save = createLabelButton('Save layout', 0.7, 0.11, actionData({ type: 'saveLayout' }));
      save.position.set(-0.35, -0.45, 0);
      root.add(save);
    }
    const summaries = ctx.namedLayoutSummaries();
    const visible = summaries.slice(0, 5);
    visible.forEach((layout, index) => {
      const y = -0.62 - index * 0.17;
      const name = createLabelButton(layout.name, 0.75, 0.1, actionData({ type: 'noop' }));
      name.position.set(-0.52, y, 0);
      root.add(name);
      const apply = createLabelButton(
        'Apply',
        0.5,
        0.1,
        actionData({ type: 'applyLayout', layoutName: layout.name }),
      );
      apply.position.set(0.18, y, 0);
      root.add(apply);
      const remove = createLabelButton(
        'Delete',
        0.5,
        0.1,
        actionData({ type: 'deleteLayout', layoutName: layout.name }),
      );
      remove.position.set(0.62, y, 0);
      root.add(remove);
    });
    if (summaries.length > 5) {
      const more = createLabelButton(
        `+${summaries.length - 5} more`,
        0.75,
        0.09,
        actionData({ type: 'noop' }),
      );
      more.position.set(-0.52, -0.62 - 5 * 0.17, 0);
      root.add(more);
    }
    const resetArmed = ctx.armedControl?.action === 'resetLayout';
    const reset = createLabelButton(
      CONFIRM_LABELS.resetLayout[resetArmed ? 1 : 0],
      0.65,
      0.1,
      actionData({ type: 'resetLayout' }, resetArmed ? ARMED_STYLE : {}),
    );
    reset.position.set(0.35, -0.45, 0);
    root.add(reset);
  },
  handleAction(action, _hit, ctx) {
    switch (action.type) {
      case 'resetLayout':
        if (!ctx.confirmControl('resetLayout')) return true;
        ctx.resetLayout();
        ctx.cue('recenter', ctx.lastSelectSource);
        return true;
      case 'saveLayout': {
        const name = ctx.saveNamedLayoutAuto();
        ctx.showToast(name ? `Saved layout "${name}"` : 'Could not save the layout');
        return true;
      }
      case 'applyLayout': {
        const result = ctx.applyNamedLayout(String(action.layoutName ?? ''));
        if (result)
          ctx.showToast(
            result.placeholders
              ? `Applied layout · ${result.applied} panes · ${result.placeholders} unavailable`
              : `Applied layout · ${result.applied} panes`,
          );
        return true;
      }
      case 'deleteLayout': {
        const removed = ctx.deleteNamedLayout(String(action.layoutName ?? ''));
        ctx.showToast(removed ? 'Layout deleted' : 'Layout not found');
        return true;
      }
      case 'layoutDepth':
        ctx.moveLayoutDepth(Number(action.direction));
        return true;
      case 'arrange':
        ctx.arrangeTerminals(action.pattern as PanelArrangement);
        return true;
      default:
        return false;
    }
  },
};
