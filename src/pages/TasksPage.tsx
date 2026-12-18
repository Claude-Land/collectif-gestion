import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button, PageHeader } from '../components/ui';
import { TaskExplorer } from '../components/TaskExplorer';
import { StatusManagerModal } from '../components/StatusManagerModal';

export default function TasksPage() {
  const { can } = useAuth();
  const [statusManagerOpen, setStatusManagerOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="Tâches"
        subtitle="Organisez le travail du collectif : priorités, échéances, sous-tâches, dépendances et suivi en liste, Kanban ou calendrier."
        actions={
          can('tasks.manage_statuses') ? (
            <Button variant="secondary" icon={<Settings2 size={16} />} onClick={() => setStatusManagerOpen(true)}>
              Gérer les statuts
            </Button>
          ) : undefined
        }
      />
      <TaskExplorer />
      <StatusManagerModal open={statusManagerOpen} onClose={() => setStatusManagerOpen(false)} />
    </>
  );
}
