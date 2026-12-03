export type DailyActivity = {
  date: string
  messageCount: number
  sessionCount: number
  toolCallCount: number
}

export type DailyModelTokens = {
  date: string
  tokensByModel: Record<string, number>
  isEstimated?: boolean
}

export type StatsSources = {
  antigravitySessions?: number
  historicalSessions?: number
  geminiCliSessions?: number
  webSessions?: number
}

export type UsageStats = {
  computedThrough: string
  updatedAt: number | null
  firstDay: string | null
  hourCounts: Record<string, number>
  daily: DailyActivity[]
  dailyTokens: DailyModelTokens[]
  sources?: StatsSources
}

export type StatsRange = 'all' | '30d' | '7d'

export type StatsTab = 'overview' | 'models'
