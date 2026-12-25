import { FormEvent, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { ChatMessage, User } from '../types';
import { api, ApiError } from '../api';

interface FanChatProps {
  matchId: string;
  messages: ChatMessage[];
  user: User | null;
  token: string | null;
  onMessageSent: (msg: ChatMessage) => void;
  onOpenAuth: () => void;
}

const QUICK_CHEERS = [
  '🔥 What a shot!',
  '🏏 Let’s go India!',
  '💛 Go Aussies!',
  '😱 Big wicket!',
];

export function FanChat({
  matchId,
  messages,
  user,
  token,
  onMessageSent,
  onOpenAuth,
}: FanChatProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const postText = async (rawText: string) => {
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    const trimmed = rawText.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const res = await api.sendChat(matchId, trimmed, token);
      onMessageSent(res.message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(`Blocked by AI Moderation: ${err.reason || err.message}`);
        } else if (err.status === 429) {
          setError('Slow down! Rate limit is 5 messages per 10 seconds.');
        } else {
          setError(err.message);
        }
      } else {
        setError('Failed to send message.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void postText(text);
  };

  return (
    <section className="card" aria-label="Live Fan Chat">
      <div className="card-header">
        <h2 className="card-title">
          <MessageSquare size={17} color="#38bdf8" />
          Fan Chat
        </h2>
        <span className="pill">AI Moderated · 5/10s</span>
      </div>

      <div className="cheer-row" aria-label="Quick crowd cheers">
        {QUICK_CHEERS.map((cheer) => (
          <button
            key={cheer}
            type="button"
            className="cheer-btn"
            disabled={sending}
            onClick={() => void postText(cheer)}
          >
            {cheer}
          </button>
        ))}
      </div>

      <div className="chat-scroll" ref={listRef} aria-live="polite">
        {messages.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.84rem', margin: 0 }}>
            No messages yet. Tap a quick cheer above or send a message!
          </p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="chat-msg">
              <div className="chat-msg-head">
                <strong style={{ color: m.userRole === 'admin' ? '#fbbf24' : 'var(--text)' }}>
                  {m.userName}
                  {m.userRole === 'admin' ? ' (Referee)' : ''}
                </strong>
                <span>
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <div>{m.text}</div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="input-row">
        <input
          type="text"
          className="input"
          placeholder={user ? 'Say something to the crowd...' : 'Sign in to join fan chat...'}
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          aria-label="Fan chat message"
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={sending}
          aria-label="Send chat message"
        >
          <Send size={15} />
        </button>
      </form>

      {error && (
        <div className="alert alert-error" role="alert">
          <ShieldAlert size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {error}
        </div>
      )}
    </section>
  );
}
