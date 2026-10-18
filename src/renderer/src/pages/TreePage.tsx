import { useCallback, useEffect, useState } from 'react';
import type { TreeSubject } from '../../../shared/types';
import { api } from '../api';
import TreeNode from '../components/TreeNode';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

function TreeSkeleton() {
  return (
    <section className="page tree-page" aria-busy="true" aria-label="正在读取知识树">
      <div className="page-head">
        <div>
          <Skeleton width={120} height={36} />
          <Skeleton width={300} height={14} />
        </div>
      </div>
      {Array.from({ length: 2 }, (_, subjectIndex) => (
        <div className="contents-subject" key={subjectIndex}>
          <Skeleton width={180} height={30} />
          <Skeleton width={90} height={16} />
          <Skeleton lines={4} height={20} />
        </div>
      ))}
    </section>
  );
}

export default function TreePage() {
  const [tree, setTree] = useState<TreeSubject[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api
      .getTree()
      .then(setTree)
      .catch((e: unknown) => setError(reasonOf(e)));
  }, []);

  useEffect(load, [load]);

  if (error) {
    return (
      <section className="page tree-page">
        <div className="page-error" role="alert">
          <span>读取知识树失败：{error}</span>
          <Button onClick={load}>重试</Button>
        </div>
      </section>
    );
  }

  if (!tree) return <TreeSkeleton />;

  const nodeCount = tree.reduce(
    (sum, subject) =>
      sum +
      subject.modules.reduce((moduleSum, module) => {
        const countNodes = (nodes: typeof module.nodes): number =>
          nodes.reduce(
            (nodeSum, node) => nodeSum + 1 + countNodes(node.children),
            0
          );
        return moduleSum + countNodes(module.nodes);
      }, 0),
    0
  );

  return (
    <section className="page tree-page">
      <div className="page-head">
        <div>
          <h1>知识树</h1>
          <p className="muted">
            按科目与模块排列的目录。点任意一行进入节点详情，查看掌握度、证据与关联任务。
          </p>
        </div>
      </div>

      {nodeCount === 0 ? (
        <EmptyState
          title="暂无知识树节点。"
          hint="完成引导后会生成四科的目标树。"
        />
      ) : (
        tree.map((subject) => (
          <section className="contents-subject" key={subject.id}>
            <h2 className="contents-subject-title">{subject.name}</h2>
            <p className="contents-subject-meta">
              {subject.examWeight} 分 · {subject.modules.length} 个模块
            </p>
            {subject.modules.map((module) => (
              <div className="contents-module" key={module.id}>
                <h3 className="contents-module-title">{module.name}</h3>
                <ul className="contents-nodes">
                  {module.nodes.map((node) => (
                    <TreeNode key={node.id} node={node} depth={0} />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))
      )}
    </section>
  );
}
