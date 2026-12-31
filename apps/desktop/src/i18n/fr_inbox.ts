import type { InboxCopy } from './types_inbox'

export const frInbox: InboxCopy = {
  title: 'Boîte de réception',
  unreadCount: (count: number) => `${count} non lus`,
  loading: 'Chargement de la boîte de réception…',
  loadFailed: 'Impossible de charger la boîte de réception',
  emptyTitle: 'Aucun résultat pour l’instant',
  emptyDesc:
    "Cette boîte de réception affiche les résultats que les tâches planifiées envoient ici. Consultez les paramètres de livraison et les exécutions récentes d'une tâche dans Tâches planifiées.",
  running: 'En cours',
  unread: 'Non lu',
  earlierResults: (count: number) => `${count} ${count === 1 ? 'résultat précédent' : 'résultats précédents'}`,
  failedCount: (count: number) => `${count} en échec`,
  runningCount: (count: number) => `${count} en cours`,
  noPreview: 'Terminée sans réponse.',
  refresh: 'Actualiser',
  refreshing: 'Actualisation…',
  markReadFailed: 'Impossible de marquer le résultat comme lu',
  newResultsTitle: (count: number) => `${count} nouveaux résultats de tâches planifiées`,
  newResultsBody: 'Ouvrez la boîte de réception pour les lire.'
}
