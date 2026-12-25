import { FormEvent, useState } from 'react';
import { Bot, Mic, MicOff, Send, Volume2 } from 'lucide-react';
import { api, ApiError } from '../api';
import { useVoiceAsk } from '../hooks/useVoiceAsk';

interface AskMatchProps {
  matchId: string;
}

interface QaItem {
  id: string;
  question: string;
  answer: string;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current score and run rate?',
  'What is the weather at the stadium?',
];

export function AskMatch({ matchId }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [
        { id: `${Date.now()}-${Math.random()}`, question: trimmed, answer: res.answer },
        ...prev.slice(0, 7),
      ]);
      setQuestion('');
      if (readAloud) {
        speakText(res.answer);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not reach Ask the Match service.');
      }
    } finally {
      setLoading(false);
    }
  };

  const { supported, listening, voiceError, startListening, speakText } = useVoiceAsk(
    (transcript) => {
      setQuestion(transcript);
      void submitQuestion(transcript);
    }
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <section className="card" aria-label="Ask the Match AI">
      <div className="card-header">
        <h2 className="card-title">
          <Bot size={17} color="#a855f7" />
          Ask the Match (AI)
        </h2>
        <button
          type="button"
          className={`btn btn-sm ${readAloud ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setReadAloud((v) => !v)}
          aria-pressed={readAloud}
          title="Read AI answers aloud"
        >
          <Volume2 size={14} />
          <span>Voice Out</span>
        </button>
      </div>

      <p style={{ margin: '0 0 10px', fontSize: '0.79rem', color: 'var(--text-muted)' }}>
        Grounded strictly in stored ball-by-ball match data — never invents stats.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {SAMPLE_QUESTIONS.map((sq) => (
          <button
            key={sq}
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => void submitQuestion(sq)}
            disabled={loading}
          >
            {sq}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="input-row">
        <input
          type="text"
          className="input"
          placeholder="Ask about top scorer, wickets, over runs..."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          aria-label="Ask a question about the match"
        />
        {supported && (
          <button
            type="button"
            className={`btn ${listening ? 'btn-primary' : ''}`}
            onClick={startListening}
            aria-label={listening ? 'Stop voice listening' : 'Voice Ask the Match'}
            title="Voice Ask the Match"
          >
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
        )}
        <button
          type="submit"
          className="btn btn-primary"
          disabled={loading}
          aria-label="Submit question"
        >
          <Send size={15} />
        </button>
      </form>

      {(error || voiceError) && (
        <div className="alert alert-error" role="alert">
          {error || voiceError}
        </div>
      )}

      {history.length > 0 && (
        <div className="stack" style={{ marginTop: 12, gap: 8 }}>
          {history.map((item) => (
            <div key={item.id} className="chat-msg">
              <div style={{ fontSize: '0.76rem', color: '#c084fc', fontWeight: 700 }}>
                Q: {item.question}
              </div>
              <div style={{ marginTop: 4, lineHeight: 1.45 }}>{item.answer}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
