import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Card, EmptyState } from '../components/ui';

export default function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        icon={<Compass size={26} />}
        title="Page introuvable"
        action={
          <Link to="/" className="btn btn-primary btn-md">
            Retour au tableau de bord
          </Link>
        }
      />
    </Card>
  );
}
