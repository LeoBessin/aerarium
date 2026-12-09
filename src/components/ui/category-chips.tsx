import * as React from 'react'
import { Star, X } from 'lucide-react'
import { categoryColor, cn } from '@/lib/utils'

/**
 * A transaction's categories. The first is the main one (marked with a star):
 * category charts count the transaction there. Clicking another category makes
 * it the main one; × removes a category.
 */
export function CategoryChips({ value, onChange, className }: {
  value: string[]
  onChange: (next: string[]) => void
  className?: string
}) {
  const makeMain = (cat: string) => onChange([cat, ...value.filter(c => c !== cat)])
  const remove = (cat: string) => onChange(value.filter(c => c !== cat))

  return (
    <div className={cn('flex flex-wrap gap-1', className)}>
      {value.map((cat, i) => {
        const main = i === 0
        return (
          <span
            key={cat}
            className={cn('chip inline-flex items-center rounded text-2xs font-medium', !main && 'opacity-80')}
            style={{ '--chip': categoryColor(cat) } as React.CSSProperties}
          >
            <button
              type="button"
              onClick={() => !main && makeMain(cat)}
              disabled={main}
              title={main ? 'Main category: charts count the transaction here' : `Make ${cat} the main category`}
              aria-label={main ? `${cat}, main category` : `Make ${cat} the main category`}
              className={cn(
                'inline-flex items-center gap-1 pl-1.5 pr-1 py-0.5 rounded-l focus:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                !main && 'hover:underline',
                main && 'cursor-default',
              )}
            >
              {main && value.length > 1 && <Star className="h-2.5 w-2.5 fill-current" aria-hidden />}
              {cat}
            </button>
            <button
              type="button"
              onClick={() => remove(cat)}
              aria-label={`Remove ${cat}`}
              title="Remove"
              className="pr-1.5 pl-0.5 py-0.5 rounded-r hover:opacity-70 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </span>
        )
      })}
    </div>
  )
}
