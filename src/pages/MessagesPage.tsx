import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, MessageSquare, Plus, Search, Send, Users } from 'lucide-react';
import { apiGet, apiPost, errorMessage } from '../lib/api';
import { addDays, formatDate, formatDateTimeShort, formatTime, fullName, relativeTime, sameDay } from '../lib/format';
import { MentionText } from '../lib/mentions';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Avatar, Button, EmptyState, ErrorState, Field, LoadingBlock, Modal, PageHeader } from '../components/ui';
import { MentionTextarea } from '../components/MentionTextarea';
import '../styles-comms.css';

type CommsMember = {
  id: number;
  firstName: string;
  lastName: string;
  email?: string;
  status?: string;
};

type LastMessage = {
  id: number;
  preview: string;
  createdAt: string;
  senderId: number | null;
  senderName: string;
};

type ConversationSummary = {
  id: number;
  title: string;
  isGroup: boolean;
  members: CommsMember[];
  others: CommsMember[];
  lastMessage: LastMessage | null;
  lastMessageAt: string;
  unreadCount: number;
};

type CommsMessage = {
  id: number;
  body: string;
  createdAt: string;
  updatedAt: string;
  sender: CommsMember | null;
  mentions: { id: number; firstName: string; lastName: string }[];
};

type ConversationDetail = {
  conversation: ConversationSummary;
  messages: CommsMessage[];
};

type OptionUser = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  roles?: { id: number; name: string }[];
};

function dayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = addDays(today, -1);
  if (sameDay(date, today)) return 'Aujourd’hui';
  if (sameDay(date, yesterday)) return 'Hier';
  return formatDate(iso);
}

function ConversationAvatar({ conversation, size = 'md' }: { conversation: ConversationSummary; size?: 'sm' | 'md' }) {
  if (conversation.isGroup) {
    return (
      <span className={`comms-group-avatar comms-group-avatar-${size}`} aria-hidden="true">
        <Users size={size === 'md' ? 18 : 15} />
      </span>
    );
  }
  const other = conversation.others[0];
  return (
    <Avatar
      id={other?.id}
      firstName={other?.firstName ?? '?'}
      lastName={other?.lastName ?? ''}
      size={size}
    />
  );
}

export default function MessagesPage() {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeParam = searchParams.get('c');
  const activeId = activeParam && /^\d+$/.test(activeParam) && Number(activeParam) > 0 ? Number(activeParam) : null;

  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const [newOpen, setNewOpen] = useState(false);
  const [newSearch, setNewSearch] = useState('');
  const [newSelected, setNewSelected] = useState<number[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [newError, setNewError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const conversationsQuery = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiGet<{ conversations: ConversationSummary[]; totalUnread: number }>('/api/conversations'),
    refetchInterval: 10000,
  });

  const activeQuery = useQuery({
    queryKey: ['conversation', activeId],
    queryFn: () => apiGet<ConversationDetail>(`/api/conversations/${activeId}`),
    enabled: activeId !== null,
    refetchInterval: activeId !== null ? 4000 : false,
  });

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: OptionUser[] }>('/api/users/options'),
    enabled: newOpen,
  });

  const conversations = conversationsQuery.data?.conversations ?? [];
  const detail = activeQuery.data;
  const messages = detail?.messages ?? [];

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.lastMessage?.preview ?? '').toLowerCase().includes(q) ||
        c.members.some((m) => fullName(m).toLowerCase().includes(q)),
    );
  }, [conversations, search]);

  const otherUsers = useMemo(() => {
    const users = usersQuery.data?.users ?? [];
    const q = newSearch.trim().toLowerCase();
    return users
      .filter((u) => u.id !== user?.id)
      .filter((u) => !q || fullName(u).toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
  }, [usersQuery.data, newSearch, user?.id]);

  // Le chargement d'une conversation la marque comme lue côté serveur.
  useEffect(() => {
    if (activeId === null || !activeQuery.data) return;
    void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }, [activeId, activeQuery.dataUpdatedAt, queryClient]);

  useEffect(() => {
    setDraft('');
  }, [activeId]);

  useEffect(() => {
    if (activeId === null) return;
    const frame = requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ block: 'end' });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId, messages.length]);

  const selectConversation = (id: number) => {
    if (id === activeId) return;
    setSearchParams({ c: String(id) }, { replace: true });
  };

  const closeConversation = () => {
    setSearchParams({}, { replace: true });
  };

  const sendMessage = async () => {
    const body = draft.trim();
    if (!body || activeId === null || sending) return;
    setSending(true);
    try {
      const res = await apiPost<{ messages: CommsMessage[] }>(`/api/conversations/${activeId}/messages`, { body });
      queryClient.setQueryData<ConversationDetail>(['conversation', activeId], (old) =>
        old ? { ...old, messages: res.messages } : old,
      );
      setDraft('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['conversations'] }),
        queryClient.invalidateQueries({ queryKey: ['notifications-summary'] }),
      ]);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSending(false);
    }
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName !== 'TEXTAREA') return;
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const openNewConversation = () => {
    setNewOpen(true);
    setNewSearch('');
    setNewSelected([]);
    setNewTitle('');
    setNewError(null);
  };

  const toggleNewMember = (id: number) => {
    setNewSelected((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  };

  const createConversation = async (event: FormEvent) => {
    event.preventDefault();
    if (!newSelected.length) {
      setNewError('Sélectionnez au moins un membre.');
      return;
    }
    setCreating(true);
    setNewError(null);
    try {
      const res = await apiPost<{ conversationId: number; created: boolean }>('/api/conversations', {
        userIds: newSelected,
        ...(newTitle.trim() ? { title: newTitle.trim() } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      setNewOpen(false);
      setSearchParams({ c: String(res.conversationId) }, { replace: true });
      toast.success(res.created ? 'Conversation créée.' : 'Conversation directe existante ouverte.');
    } catch (error) {
      setNewError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  let lastDayKey = '';
  let lastSenderKey: string | number | null = null;
  let lastMessageTime = 0;

  return (
    <div className="page comms-page">
      <PageHeader
        title="Messagerie"
        subtitle="Échangez en direct ou en groupe avec les membres du collectif."
        actions={
          <Button icon={<Plus size={16} />} onClick={openNewConversation}>
            Nouvelle conversation
          </Button>
        }
      />

      <div className={`card comms-messages-shell ${activeId !== null ? 'has-active' : ''}`}>
        <aside className="comms-conv-pane" aria-label="Liste des conversations">
          <div className="comms-conv-pane-head">
            <div className="comms-conv-pane-title">
              <span>Conversations</span>
              {conversationsQuery.data && conversationsQuery.data.totalUnread > 0 && (
                <span className="comms-pane-count">{conversationsQuery.data.totalUnread} non lu{conversationsQuery.data.totalUnread > 1 ? 's' : ''}</span>
              )}
            </div>
            <div className="comms-search">
              <Search size={15} />
              <input
                className="input input-sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher…"
                aria-label="Rechercher une conversation"
              />
            </div>
          </div>

          <div className="comms-conv-list">
            {conversationsQuery.isLoading && <LoadingBlock label="Chargement des conversations…" />}
            {conversationsQuery.isError && (
              <ErrorState message={errorMessage(conversationsQuery.error)} onRetry={() => void conversationsQuery.refetch()} />
            )}
            {conversationsQuery.isSuccess && conversations.length === 0 && (
              <EmptyState
                compact
                icon={<MessageSquare size={22} />}
                title="Aucune conversation"
                description="Démarrez un échange direct ou créez un groupe avec les membres de votre équipe."
                action={
                  <Button size="sm" variant="subtle" icon={<Plus size={14} />} onClick={openNewConversation}>
                    Nouvelle conversation
                  </Button>
                }
              />
            )}
            {conversationsQuery.isSuccess && conversations.length > 0 && filteredConversations.length === 0 && (
              <EmptyState compact icon={<Search size={20} />} title="Aucun résultat" description="Aucune conversation ne correspond à cette recherche." />
            )}
            {filteredConversations.map((c) => {
              const prefix = c.lastMessage
                ? c.lastMessage.senderId === user?.id
                  ? 'Vous : '
                  : c.isGroup
                    ? `${c.lastMessage.senderName.split(' ')[0]} : `
                    : ''
                : '';
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`comms-conv-item ${activeId === c.id ? 'active' : ''} ${c.unreadCount > 0 ? 'unread' : ''}`}
                  onClick={() => selectConversation(c.id)}
                  aria-current={activeId === c.id ? 'true' : undefined}
                >
                  <ConversationAvatar conversation={c} />
                  <span className="comms-conv-main">
                    <span className="comms-conv-top">
                      <span className="comms-conv-title">{c.title}</span>
                      <span className="comms-conv-time">{relativeTime(c.lastMessageAt)}</span>
                    </span>
                    <span className="comms-conv-bottom">
                      <span className="comms-conv-preview">
                        {c.lastMessage ? `${prefix}${c.lastMessage.preview}` : 'Aucun message pour le moment'}
                      </span>
                      {c.unreadCount > 0 && <span className="comms-conv-unread">{c.unreadCount}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="comms-chat-pane" aria-label="Conversation active">
          {activeId === null && (
            <div className="comms-chat-empty">
              <EmptyState
                icon={<MessageSquare size={24} />}
                title="Sélectionnez une conversation"
                description="Choisissez un échange dans la liste ou créez une nouvelle conversation pour commencer."
                action={
                  <Button variant="secondary" icon={<Plus size={15} />} onClick={openNewConversation}>
                    Nouvelle conversation
                  </Button>
                }
              />
            </div>
          )}

          {activeId !== null && activeQuery.isLoading && (
            <div className="comms-chat-empty">
              <LoadingBlock label="Ouverture de la conversation…" />
            </div>
          )}

          {activeId !== null && activeQuery.isError && (
            <div className="comms-chat-empty">
              <ErrorState message={errorMessage(activeQuery.error)} onRetry={() => void activeQuery.refetch()} />
              <div className="comms-chat-error-back">
                <Button variant="ghost" size="sm" icon={<ArrowLeft size={15} />} onClick={closeConversation}>
                  Retour aux conversations
                </Button>
              </div>
            </div>
          )}

          {activeId !== null && detail && (
            <>
              <header className="comms-chat-head">
                <button type="button" className="icon-btn comms-chat-back" onClick={closeConversation} aria-label="Retour aux conversations">
                  <ArrowLeft size={19} />
                </button>
                <ConversationAvatar conversation={detail.conversation} />
                <div className="comms-chat-head-info">
                  <h2>{detail.conversation.title}</h2>
                  <p>
                    {detail.conversation.isGroup
                      ? `${detail.conversation.members.length} participant${detail.conversation.members.length > 1 ? 's' : ''} · ${detail.conversation.members
                          .map((m) => fullName(m))
                          .join(', ')}`
                      : detail.conversation.others[0]?.email ?? 'Conversation directe'}
                  </p>
                </div>
              </header>

              <div className="comms-messages" role="log" aria-live="polite">
                {messages.length === 0 && (
                  <div className="comms-no-message">
                    <EmptyState
                      compact
                      icon={<MessageSquare size={20} />}
                      title="Démarrez la conversation"
                      description="Envoyez le premier message ci-dessous."
                    />
                  </div>
                )}
                {messages.map((m, index) => {
                  const date = new Date(m.createdAt);
                  const dayKey = date.toDateString();
                  const showDay = dayKey !== lastDayKey;
                  if (showDay) lastDayKey = dayKey;
                  const mine = m.sender?.id === user?.id;
                  const senderKey = m.sender?.id ?? 'deleted';
                  const prev = index > 0 ? messages[index - 1] : null;
                  const prevTime = prev ? new Date(prev.createdAt).getTime() : 0;
                  const showSender = showDay || senderKey !== lastSenderKey || date.getTime() - lastMessageTime > 5 * 60 * 1000;
                  lastSenderKey = senderKey;
                  lastMessageTime = date.getTime();
                  return (
                    <div key={m.id}>
                      {showDay && (
                        <div className="comms-day-sep">
                          <span>{dayLabel(m.createdAt)}</span>
                        </div>
                      )}
                      <div className={`comms-msg-row ${mine ? 'mine' : 'theirs'} ${showSender ? 'group-start' : 'group-cont'}`}>
                        {!mine && (
                          showSender ? (
                            <Avatar
                              id={m.sender?.id ?? 0}
                              firstName={m.sender?.firstName ?? '?'}
                              lastName={m.sender?.lastName ?? ''}
                              size="sm"
                            />
                          ) : (
                            <span className="comms-msg-avatar-spacer" />
                          )
                        )}
                        <div className="comms-msg-content">
                          {!mine && showSender && (
                            <span className="comms-msg-sender">
                              {m.sender ? fullName(m.sender) : 'Membre supprimé'}
                              {m.sender?.status === 'disabled' ? ' · désactivé' : ''}
                            </span>
                          )}
                          <div className={`comms-msg-bubble ${mine ? 'mine' : 'theirs'}`} title={formatDateTimeShort(m.createdAt)}>
                            <MentionText text={m.body} />
                          </div>
                          <span className="comms-msg-time">{formatTime(m.createdAt)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>

              <div className="comms-composer">
                <div className="comms-composer-field" onKeyDown={handleComposerKeyDown}>
                  <MentionTextarea
                    id="comms-message-input"
                    value={draft}
                    onChange={setDraft}
                    members={detail.conversation.members}
                    placeholder="Écrire un message…"
                    rows={2}
                    disabled={sending}
                    showPreview={false}
                  />
                </div>
                <div className="comms-composer-foot">
                  <span className="comms-composer-hint">Entrée pour envoyer · Maj+Entrée pour une nouvelle ligne</span>
                  <Button
                    icon={<Send size={15} />}
                    loading={sending}
                    disabled={!draft.trim()}
                    onClick={() => void sendMessage()}
                  >
                    Envoyer
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      <Modal
        open={newOpen}
        onClose={() => !creating && setNewOpen(false)}
        title="Nouvelle conversation"
        subtitle="Message direct avec un membre ou groupe de discussion."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNewOpen(false)} disabled={creating}>
              Annuler
            </Button>
            <Button type="submit" form="comms-new-conversation-form" loading={creating} disabled={newSelected.length === 0}>
              {newSelected.length > 1 ? 'Créer le groupe' : 'Ouvrir la conversation'}
            </Button>
          </>
        }
      >
        <form id="comms-new-conversation-form" onSubmit={createConversation} className="stack">
          {newError && <div className="form-error-banner">{newError}</div>}
          <div className="comms-search">
            <Search size={15} />
            <input
              className="input input-sm"
              value={newSearch}
              onChange={(e) => setNewSearch(e.target.value)}
              placeholder="Rechercher un membre…"
              aria-label="Rechercher un membre"
            />
          </div>
          <div>
            <div className="field-label mb-8">
              Destinataires <span className="req">*</span>
              <span className="muted small" style={{ fontWeight: 400 }}> — {newSelected.length} sélectionné{newSelected.length > 1 ? 's' : ''}</span>
            </div>
            <div className="comms-member-list">
              {usersQuery.isLoading && <LoadingBlock label="Chargement des membres…" />}
              {usersQuery.isError && <ErrorState message={errorMessage(usersQuery.error)} onRetry={() => void usersQuery.refetch()} />}
              {usersQuery.isSuccess && otherUsers.length === 0 && (
                <p className="muted small" style={{ padding: '10px 4px' }}>Aucun membre ne correspond à cette recherche.</p>
              )}
              {otherUsers.map((u) => (
                <label key={u.id} className={`comms-member-option ${newSelected.includes(u.id) ? 'selected' : ''}`}>
                  <input type="checkbox" checked={newSelected.includes(u.id)} onChange={() => toggleNewMember(u.id)} />
                  <Avatar id={u.id} firstName={u.firstName} lastName={u.lastName} size="sm" />
                  <span className="comms-member-option-info">
                    <strong>{fullName(u)}</strong>
                    <span>{u.email}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <Field
            label="Titre du groupe (facultatif)"
            hint={
              newSelected.length <= 1
                ? 'Avec un seul destinataire et sans titre, la conversation est un message direct (elle réutilise l’échange existant s’il y en a déjà un).'
                : 'Donnez un nom au groupe pour le retrouver facilement. Sans titre, les prénoms des participants sont affichés.'
            }
          >
            <input
              className="input"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ex. Équipe Festival"
              maxLength={120}
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
