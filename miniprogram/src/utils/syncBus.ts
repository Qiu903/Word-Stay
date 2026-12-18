// 本地数据变更总线：storage 写入后广播，云同步据此安排上传
export type LocalChangeKind =
  | 'progress'
  | 'settings'
  | 'activity'
  | 'favorites'
  | 'notebook'
  | 'clear'
  | 'cloud';

type LocalChangeListener = (kind: LocalChangeKind) => void;

const listeners = new Set<LocalChangeListener>();

export function onLocalChange(listener: LocalChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitLocalChange(kind: LocalChangeKind): void {
  listeners.forEach((listener) => {
    try {
      listener(kind);
    } catch (error) {
      console.error('[SyncBus] 监听器执行失败', error);
    }
  });
}
