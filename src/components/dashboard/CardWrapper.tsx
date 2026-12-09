import { useState } from 'react'
import { X, GripVertical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  TotalCard, NetCard, TopCategoriesCard, DailyBreakdownCard,
  AvgDailyPerPeriodCard, BudgetVsActualCard, TopCategoryPerPeriodCard, CategoryBreakdownCard, AccountBalancesCard,
} from './cards/CardRenderers'
import type { CardProps } from './cards/CardRenderers'

type Props = CardProps & {
  onRemove: () => void
  /** False where cards are stacked and can't be moved. */
  draggable?: boolean
}

export function CardWrapper({ onRemove, draggable = true, ...cardProps }: Props) {
  const [hovered, setHovered] = useState(false)
  const { card } = cardProps

  function renderCard() {
    switch (card.type) {
      case 'total': return <TotalCard {...cardProps} />
      case 'net': return <NetCard {...cardProps} />
      case 'top-categories': return <TopCategoriesCard {...cardProps} />
      case 'daily-breakdown': return <DailyBreakdownCard {...cardProps} />
      case 'avg-daily-per-period': return <AvgDailyPerPeriodCard {...cardProps} />
      case 'budget-vs-actual': return <BudgetVsActualCard {...cardProps} />
      case 'top-category-per-period': return <TopCategoryPerPeriodCard {...cardProps} />
      case 'category-breakdown': return <CategoryBreakdownCard {...cardProps} />
      case 'account-balances': return <AccountBalancesCard {...cardProps} />
    }
  }

  return (
    <section
      aria-label={card.title}
      className="flex flex-col bg-surface border border-border rounded-lg overflow-hidden h-full"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Card header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border shrink-0">
        {draggable && (
          <div className="drag-handle cursor-grab text-text-disabled hover:text-text-muted transition-colors" aria-hidden>
            <GripVertical className="h-4 w-4" />
          </div>
        )}
        <h2 className="text-xs font-medium text-text-secondary flex-1 truncate">{card.title}</h2>
        <Button
          variant="ghost"
          size="icon"
          // Shown on hover, and on keyboard focus so it can be reached without a mouse
          // Touch screens have no hover, so it's always shown there
          className={`h-5 w-5 transition-opacity focus-visible:opacity-100 ${hovered ? 'opacity-100' : '[@media(hover:hover)]:opacity-0'}`}
          onClick={onRemove}
          aria-label={`Remove card ${card.title}`}
        >
          <X className="h-3 w-3" />
        </Button>
      </div>

      {/* Card body */}
      <div className="flex-1 p-3 min-h-0">
        {renderCard()}
      </div>
    </section>
  )
}
