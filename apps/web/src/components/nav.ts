import {
  MessageSquare, Network, Database, Wrench, History, SlidersHorizontal, type LucideIcon,
} from 'lucide-react'
import type { PageId } from './Layout'

export const NAV_ITEMS: { id: PageId; Icon: LucideIcon; label: string; short: string }[] = [
  { id: 'chat', Icon: MessageSquare, label: 'Conversa', short: 'Chat' },
  { id: 'brain', Icon: Network, label: 'Mapa neural', short: 'Mapa' },
  { id: 'memory', Icon: Database, label: 'Memória', short: 'Memória' },
  { id: 'tools', Icon: Wrench, label: 'Ferramentas', short: 'Tools' },
  { id: 'history', Icon: History, label: 'Histórico', short: 'Histórico' },
  { id: 'rules', Icon: SlidersHorizontal, label: 'Ajustes', short: 'Ajustes' },
]
