import { memo, useId, useMemo } from 'react';
import type { SparseTreeNode } from '@fsf/shared';
import { descendants, tidyTree, type LayoutNode } from '../../lib/tidyTree';

const CARD_WIDTH = 160;
const PHOTO_SIZE = 60;
const BADGE_WIDTH = 32;
const BADGE_HEIGHT = 18;
const BADGE_X = CARD_WIDTH / 2 - BADGE_WIDTH / 2 - 12;
const NAME_LINE_HEIGHT = 14;
const TAG_GAP = 4;

const colors = {
  text: 'var(--color-app-text, #ffffff)',
  muted: 'var(--color-app-text-muted, #9ca3af)',
  subtle: 'var(--color-app-text-subtle, #6b7280)',
  card: 'var(--color-app-card, #1a1a1a)',
  border: 'var(--color-app-border, #2a2a2a)',
  secondary: 'var(--color-app-bg-secondary, #171717)',
  paternal: '#60a5fa',
  maternal: '#f472b6',
};

function nameLines(name: string): number {
  return Math.ceil(name.length / 20);
}

function cardHeight(person: SparseTreeNode): number {
  return 114 + nameLines(person.name) * NAME_LINE_HEIGHT + (person.tags?.length ? 20 : 0);
}

function lineageOrder(a: SparseTreeNode, b: SparseTreeNode): number {
  if (a.lineageFromParent === 'paternal' && b.lineageFromParent === 'maternal') return -1;
  if (a.lineageFromParent === 'maternal' && b.lineageFromParent === 'paternal') return 1;
  return a.name.localeCompare(b.name);
}

function AncestorLink({ source, target }: { source: LayoutNode<SparseTreeNode>; target: LayoutNode<SparseTreeNode> }) {
  // Connect from the descendant's lineage badge to the bottom of the ancestor card.
  const lineage = target.data.lineageFromParent;
  const badge = lineage === 'paternal' || lineage === 'maternal';
  const badgeOffset = lineage === 'paternal' ? -BADGE_X : BADGE_X;
  const startX = source.x + (badge ? badgeOffset : 0);
  const startY = source.y - cardHeight(source.data) / 2 - (badge ? BADGE_HEIGHT / 2 : 0);
  const endX = target.x;
  const endY = target.y + cardHeight(target.data) / 2;
  const midX = (startX + endX) / 2;
  const midY = (startY + endY) / 2;
  const skipped = target.data.generationsSkipped ?? 0;
  const labelWidth = skipped > 99 ? 70 : 55;

  return (
    <g className="link-group">
      <path
        className="link"
        fill="none"
        stroke={colors.border}
        strokeWidth={2}
        strokeDasharray={skipped ? '6,4' : 'none'}
        d={`M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`}
      />
      {skipped > 0 && (
        <>
          <rect x={midX - labelWidth / 2} y={midY - 12} width={labelWidth} height={24} rx={12} fill={colors.card} stroke={colors.border} />
          <text x={midX} y={midY + 4} textAnchor="middle" fontSize="11px" fontWeight={500} fill={colors.muted}>
            {skipped} gen
          </text>
        </>
      )}
    </g>
  );
}

function LineageBadge({ lineage, y }: { lineage: 'paternal' | 'maternal'; y: number }) {
  const paternal = lineage === 'paternal';
  const x = paternal ? -BADGE_X : BADGE_X;
  return (
    <>
      <rect x={x - BADGE_WIDTH / 2} y={y - BADGE_HEIGHT / 2} width={BADGE_WIDTH} height={BADGE_HEIGHT} rx={9} fill={colors.card} stroke={colors[lineage]} strokeWidth={2} />
      <text x={x} y={y - 1} textAnchor="middle" dominantBaseline="central" fontSize="11px" fill={colors[lineage]}>
        {paternal ? '♂' : '♀'}
      </text>
    </>
  );
}

function Portrait({ person, y }: { person: SparseTreeNode; y: number }) {
  const clipId = useId();
  if (person.photoUrl) {
    return (
      <>
        <clipPath id={clipId}>
          <circle cy={y} r={PHOTO_SIZE / 2} />
        </clipPath>
        <image
          x={-PHOTO_SIZE / 2}
          y={y - PHOTO_SIZE / 2}
          width={PHOTO_SIZE}
          height={PHOTO_SIZE}
          clipPath={`url(#${clipId})`}
          href={person.photoUrl}
          preserveAspectRatio="xMidYMid slice"
        />
      </>
    );
  }

  return (
    <g transform={`translate(0, ${y})`}>
      <circle r={PHOTO_SIZE / 2} fill={colors.secondary} stroke={colors.border} />
      <circle cy={-7.2} r={10.8} fill={colors.subtle} fillOpacity={0.65} />
      <path
        d="M -16.8 19.2 C -16.8 12.6 -8.4 6.6 -8.4 6.6 L 8.4 6.6 C 8.4 6.6 16.8 12.6 16.8 19.2 Z"
        fill={colors.muted}
        fillOpacity={0.8}
      />
    </g>
  );
}

function PersonCard({ node, onSelect }: { node: LayoutNode<SparseTreeNode>; onSelect: (person: SparseTreeNode) => void }) {
  const person = node.data;
  const height = cardHeight(person);
  const top = -height / 2;
  const nameHeight = nameLines(person.name) * NAME_LINE_HEIGHT;
  const tags = person.tags ?? [];
  const tagWidths = tags.map(tag => tag.length * 5.5 + 12);
  const tagsWidth = tagWidths.reduce((total, width) => total + width, 0) + Math.max(0, tags.length - 1) * TAG_GAP;
  const tagsY = top + PHOTO_SIZE + 58 + nameHeight;
  let tagX = -tagsWidth / 2;
  const badgeTop = person.hasPaternal || person.hasMaternal ? BADGE_HEIGHT / 2 : 0;
  const buttonWidth = Math.max(CARD_WIDTH, tagsWidth);

  return (
    <g className="node" transform={`translate(${node.x},${node.y})`}>
      <g aria-hidden="true" pointerEvents="none">
        <rect x={-CARD_WIDTH / 2} y={top} width={CARD_WIDTH} height={height} rx={10} fill={colors.card} stroke={colors.border} />
        <Portrait person={person} y={top + 12 + PHOTO_SIZE / 2} />

        {/* Keep names wrapped at full length for SVG exports. */}
        <foreignObject x={-CARD_WIDTH / 2 + 8} y={top + PHOTO_SIZE + 24} width={CARD_WIDTH - 16} height={200}>
          <div style={{ fontSize: 11, fontWeight: 600, color: colors.text, lineHeight: 1.3, textAlign: 'center', wordBreak: 'break-word' }}>
            {person.name}
          </div>
        </foreignObject>
        <text x={0} y={top + PHOTO_SIZE + 42 + nameHeight} textAnchor="middle" fontSize="10px" fill={colors.muted}>
          {person.lifespan}
        </text>

        {tags.map((tag, index) => {
          const width = tagWidths[index];
          const x = tagX;
          tagX += width + TAG_GAP;
          return (
            <g key={index}>
              <rect x={x} y={tagsY} width={width} height={14} rx={7} fill="#3b82f6" opacity={0.15} />
              <text x={x + width / 2} y={tagsY + 10} textAnchor="middle" fontSize="8px" fontWeight={500} fill={colors.paternal}>
                {tag}
              </text>
            </g>
          );
        })}

        {person.hasPaternal && <LineageBadge lineage="paternal" y={top} />}
        {person.hasMaternal && <LineageBadge lineage="maternal" y={top} />}
      </g>
      <foreignObject data-tree-card-control x={-buttonWidth / 2} y={top - badgeTop} width={buttonWidth} height={height + badgeTop}>
        <button
          type="button"
          aria-label={person.name}
          title={person.name}
          className="block h-full w-full cursor-pointer rounded-[10px] bg-transparent focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-app-accent"
          onClick={() => onSelect(person)}
        />
      </foreignObject>
    </g>
  );
}

export const SparseTreeDrawing = memo(function SparseTreeDrawing({
  root,
  onSelect,
}: {
  root: SparseTreeNode;
  onSelect: (person: SparseTreeNode) => void;
}) {
  const nodes = useMemo(() => descendants(tidyTree(root, person => person.children, lineageOrder, {
    nodeSize: [180, -220],
    separation: (a, b) => a.parent === b.parent ? 1.2 : 1.8,
  })), [root]);

  return (
    <>
      {nodes.map((node, index) => node.parent && <AncestorLink key={index} source={node.parent} target={node} />)}
      {nodes.map((node, index) => node.data.nodeType !== 'junction' && <PersonCard key={index} node={node} onSelect={onSelect} />)}
    </>
  );
});
