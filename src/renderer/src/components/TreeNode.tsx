import { Link } from 'react-router-dom';
import type { TreeNode as TreeNodeType } from '../../../shared/types';

/**
 * 目录式节点行：整行是可点击的链接，掌握度用细线与一位小数表达，
 * 权重退到次要位置。children 递归缩进，缩进由 depth 决定。
 */
export default function TreeNode({
  node,
  depth
}: {
  node: TreeNodeType;
  depth: number;
}) {
  const mastery = Math.max(0, Math.min(5, node.state.mastery));
  const pct = (mastery / 5) * 100;

  return (
    <li className="contents-node">
      <Link
        className="contents-row"
        to={`/tree/${node.id}`}
        style={{ paddingLeft: `${depth * 18}px` }}
      >
        <span className="contents-row-title">{node.title}</span>
        <span className="contents-mastery" aria-hidden="true">
          <span
            className="contents-mastery-fill"
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className="contents-mastery-value">{mastery.toFixed(1)}</span>
        <span className="contents-weight">权重 {node.examWeight}</span>
      </Link>
      {node.children.length > 0 && (
        <ul className="contents-children">
          {node.children.map((child) => (
            <TreeNode key={child.id} node={child} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}
