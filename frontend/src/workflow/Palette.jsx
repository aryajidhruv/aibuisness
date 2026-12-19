import { CATEGORY_ORDER, CATEGORY_STYLE, ICONS } from './presentation'

// Node library. Built from the backend catalog; unfinished nodes are visible but cannot be added.
export default function Palette({ catalog, onAdd, embedded = false }) {
  return (
    <div style={embedded ? { padding: '12px 0' } : { width: 190, background: 'rgba(6,8,15,0.85)', borderRight: '1px solid rgba(255,255,255,0.05)', overflowY: 'auto', padding: '12px 0', flexShrink: 0 }}>
      <div style={{ padding: '4px 12px 8px', fontSize: 10, color: '#475569', fontWeight: 700, letterSpacing: '0.1em' }}>NODE LIBRARY</div>
      {CATEGORY_ORDER.map((category) => {
        const items = catalog.filter((n) => n.category === category)
        if (items.length === 0) return null
        const style = CATEGORY_STYLE[category]
        return (
          <div key={category}>
            <div style={{ padding: '8px 12px 4px', fontSize: 9, color: '#475569', fontWeight: 'bold', letterSpacing: 1 }}>{style.title}</div>
            {items.map((item) => {
              const ready = item.status === 'ready'
              return (
                <div
                  key={item.type}
                  title={item.description}
                  draggable={ready}
                  onDragStart={(e) => { e.dataTransfer.setData('nodeType', item.type); e.dataTransfer.effectAllowed = 'move' }}
                  onClick={() => ready && onAdd(item.type)}
                  style={{
                    padding: '7px 12px', fontSize: 12, color: ready ? '#cbd5e1' : '#475569', cursor: ready ? 'grab' : 'not-allowed',
                    display: 'flex', alignItems: 'center', gap: 8, userSelect: 'none', borderLeft: `2px solid ${ready ? style.color : 'transparent'}`,
                  }}
                >
                  <span style={{ opacity: ready ? 1 : 0.5 }}>{ICONS[item.type] || '⚙️'}</span>
                  <span style={{ flex: 1 }}>{item.label}</span>
                  {!ready && <span style={{ fontSize: 8, border: '1px solid #334155', borderRadius: 999, padding: '1px 5px', color: '#64748b' }}>SOON</span>}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
