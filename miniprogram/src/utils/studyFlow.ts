export type StudyNextAction = 'advance' | 'finish' | 'blocked';

/**
 * 决定点击/左滑“下一个词块”后的动作。
 * 最后一张且已作答时进入结算；只有尚未作答的最后一张才提示不能前进。
 * 单独成纯函数便于回归测试（复习选择题与取消自动翻页都依赖该分支）。
 */
export function resolveStudyNext(
  index: number,
  total: number,
  completed: boolean,
): StudyNextAction {
  if (index + 1 >= total) {
    return completed ? 'finish' : 'blocked';
  }
  return 'advance';
}
