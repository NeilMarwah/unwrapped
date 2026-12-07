// Local (free) category fallback: keyword regexes over config.js CATEGORIES + 'Texting & Dating'.
// categorize(title, firstPrompt) -> category name. Title hits weigh double.
import { CATEGORIES } from './config.js';

export const TEXTING = 'Texting & Dating';

const RULES = {
  'Coding & Debugging': /\b(python|javascript|typescript|js|css|html|sql|java|rust|golang|c\+\+|react|node|api|bug|debug\w*|code|coding|function|regex|pandas|flask|fastapi|django|pytest|git|docker|compile\w*|stack ?trace|traceback|exception|keyerror|script|algorithm|recursion|async|endpoint|database|json|npm)\b/gi,
  'School & Homework': /\b(homework|essay|assignment|exam|midterm|quiz|professor|syllabus|thesis|lecture|calculus|algebra|eigen\w*|vector|matrix|matrices|proof|worksheet|college|scholarship|common app|personal statement|gpa|lab report|chemistry|physics|biology)\b/gi,
  'Writing & Editing': /\b(rewrite|proofread|edit|editing|grammar|paragraph|blog|article|caption|tone|rephrase|summari[sz]e|draft|newsletter|copywriting|headline)\b/gi,
  'Work & Career': /\b(resume|cv|cover letter|interview|linkedin|manager|promotion|salary|job|career|recruiter|meeting|performance review|coworker|boss|email to|presentation|offer letter|product manager)\b/gi,
  'Learning & Curiosity': /\b(explain|how does|why does|what is|what does|history of|difference between|eli5|like im 5|teach me|learn\w*|intuition|meaning of|philosophy|science)\b/gi,
  'Health & Fitness': /\b(workout|gym|squat|protein|calories|macros|marathon|running|run a|diet|cutting|bulking|sleep|injury|back hurts|symptom|doctor|training plan|push pull|stretch\w*|weight loss)\b/gi,
  'Relationships & Feelings': /\b(breakup|broke up|anxious|anxiety|lonely|sad|depress\w*|grief|feel(ing)? lost|therapy|feelings|cry|friendship|family|moving on|self[- ]esteem|vent)\b/gi,
  'Money & Business': /\b(startup|pitch deck|pricing|saas|revenue|invest\w*|stocks?|budget\w*|tax(es)?|business|customers?|landing page|marketing|seed round|side hustle|valuation|mortgage)\b/gi,
  'Creative Projects': /\b(novel|story|character|worldbuilding|magic system|plot|poem|lyrics|song|screenplay|chapter|villain|fantasy|dnd|campaign|art|design|music|dj)\b/gi,
  'Tech Support': /\b(wifi|router|printer|iphone|android|windows|mac(book)?|laptop|bluetooth|install|driver|update failed|keyboard|not turning on|reset|password manager|excel formula|spreadsheet)\b/gi,
  'Planning & Travel': /\b(trip|itinerary|travel|flight|hotel|visa|jr pass|tokyo|kyoto|osaka|vacation|road trip|packing|airbnb|days in|things to do|weekend in)\b/gi,
  'Food & Cooking': /\b(recipe|cook\w*|chili|pasta|sourdough|meal prep|dinner|vegan|bake|baking|chickpeas|ingredients|grocery|ramen)\b/gi,
  'Entertainment & Games': /\b(game|gaming|movie|netflix|anime|tv show|series|book recommendation|minecraft|zelda|elden ring|trivia|riddle|fantasy football|playlist|tabletop)\b/gi,
  [TEXTING]: /\b(text(ing)? (my|her|him|them|back)|reply to (my|her|him)|double text|left (me )?on read|my crush|situationship|hinge|tinder|bumble|rizz|first date|ask (her|him) out|dm (her|him)|my ex|dating|group ?chat|what should i (say|text|reply|send))\b/gi,
};

const ORDER = [...CATEGORIES.filter((c) => c !== 'Other'), ...(CATEGORIES.includes(TEXTING) ? [] : [TEXTING])];

const countMatches = (re, text) => (text ? (text.match(re) || []).length : 0);

/** Best category for a conversation from its title and first prompt; 'Other' when nothing matches. */
export function categorize(title = '', firstPrompt = '') {
  let best = 'Other';
  let bestScore = 0;
  for (const cat of ORDER) {
    const re = RULES[cat];
    if (!re) continue;
    const score = 2 * countMatches(re, title) + countMatches(re, firstPrompt.slice(0, 400));
    if (score > bestScore) { best = cat; bestScore = score; }
  }
  return best;
}

/** [{name, count, share}] sorted desc over conversations (title + first user message). */
export function localCategories(conversations) {
  const counts = new Map();
  for (const c of conversations) {
    const first = c.messages?.find((m) => m.role === 'user')?.text || '';
    const cat = categorize(c.title || '', first);
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  const total = conversations.length || 1;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count, share: Math.round((count / total) * 1000) / 1000 }));
}
