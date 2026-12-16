import type { AccountStatus, UserRole } from './schema/auth.js';
import type { CommunityStatus } from './schema/community.js';
import type { ThreadState, VoteValue } from './schema/post.js';
import type { ResourceMimeType } from './schema/stored-file.js';

export const DEMO_IDS = {
  communities: {
    cs201: '10000000-0000-4000-8000-000000000101',
    cs301: '10000000-0000-4000-8000-000000000102',
    math204: '10000000-0000-4000-8000-000000000103',
    cs100Archived: '10000000-0000-4000-8000-000000000104',
  },
  questions: {
    avlVsRedBlack: '20000000-0000-4000-8000-000000000201',
    dijkstraNegative: '20000000-0000-4000-8000-000000000202',
    sortingSummaryClosed: '20000000-0000-4000-8000-000000000203',
    btreeVsGin: '20000000-0000-4000-8000-000000000204',
    eigenvaluesPca: '20000000-0000-4000-8000-000000000205',
    archivedSeminarLocked: '20000000-0000-4000-8000-000000000206',
  },
  answers: {
    avlMentorAccepted: '30000000-0000-4000-8000-000000000301',
    avlPeerBenchmarks: '30000000-0000-4000-8000-000000000302',
    sortingStudentStability: '30000000-0000-4000-8000-000000000303',
    btreeMentorAccepted: '30000000-0000-4000-8000-000000000304',
  },
  comments: {
    avlQuestionClarification: '40000000-0000-4000-8000-000000000401',
    avlAcceptedFollowup: '40000000-0000-4000-8000-000000000402',
    sortingClosedNote: '40000000-0000-4000-8000-000000000403',
  },
  resources: {
    cs201TreesPdf: '50000000-0000-4000-8000-000000000501',
    cs201GraphsTxt: '50000000-0000-4000-8000-000000000502',
    cs201RotationPng: '50000000-0000-4000-8000-000000000503',
    cs301PostgresPdf: '50000000-0000-4000-8000-000000000504',
    cs201DpDraft: '50000000-0000-4000-8000-000000000505',
  },
  storedFiles: {
    cs201TreesPdf: '60000000-0000-4000-8000-000000000601',
    cs201GraphsTxt: '60000000-0000-4000-8000-000000000602',
    cs201RotationPng: '60000000-0000-4000-8000-000000000603',
    cs301PostgresPdf: '60000000-0000-4000-8000-000000000604',
  },
} as const;

export type DemoUserKey =
  | 'admin'
  | 'mentor'
  | 'studentPrimary'
  | 'studentPeer'
  | 'studentSuspended';

export type DemoCommunityKey = keyof typeof DEMO_IDS.communities;

export interface DemoUserSeed {
  key: DemoUserKey;
  name: string;
  email: string;
  password: string;
  role: UserRole;
  status: AccountStatus;
  suspensionReason: string | null;
}

export interface DemoCommunitySeed {
  key: DemoCommunityKey;
  id: string;
  code: string;
  name: string;
  description: string;
  status: CommunityStatus;
  members: readonly DemoUserKey[];
}

export interface DemoQuestionSeed {
  id: string;
  communityKey: DemoCommunityKey;
  authorKey: DemoUserKey;
  title: string;
  body: string;
  threadState: ThreadState;
}

export interface DemoAnswerSeed {
  id: string;
  questionId: string;
  communityKey: DemoCommunityKey;
  authorKey: DemoUserKey;
  body: string;
  accepted: boolean;
}

export interface DemoCommentSeed {
  id: string;
  parentId: string;
  communityKey: DemoCommunityKey;
  authorKey: DemoUserKey;
  body: string;
}

export interface DemoVoteSeed {
  answerId: string;
  voterKey: DemoUserKey;
  value: VoteValue;
}

export interface DemoResourceSeed {
  id: string;
  communityKey: DemoCommunityKey;
  authorKey: DemoUserKey;
  title: string;
  description: string;
  status: 'published' | 'awaiting_file';
  file?: {
    id: string;
    originalName: string;
    mimeType: ResourceMimeType;
    buildBuffer: () => Buffer;
  };
}

/** Builds a minimal valid PDF-1.4 document with readable text that passes magic-byte checks. */
export function buildSamplePdfBuffer(heading: string, bodyLine: string): Buffer {
  const escapePdfText = (value: string): string =>
    value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const streamContent = `BT\n/F1 14 Tf\n50 750 Td\n(${escapePdfText(heading)}) Tj\n0 -24 Td\n/F1 11 Tf\n(${escapePdfText(bodyLine)}) Tj\nET\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    const offset = String(offsets[i] ?? 0).padStart(10, '0');
    pdf += `${offset} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

/** Valid 1x1 PNG buffer (89 50 4E 47 0D 0A 1A 0A signature with valid IHDR/IDAT/IEND chunks). */
export function buildSamplePngBuffer(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
}

export const DEMO_USERS: readonly DemoUserSeed[] = [
  {
    key: 'admin',
    name: 'Dr. Sarah Admin',
    email: 'admin@educonnect.edu',
    password: 'Admin1234!',
    role: 'admin',
    status: 'active',
    suspensionReason: null,
  },
  {
    key: 'mentor',
    name: 'Bilal Mentor',
    email: 'bilal.mentor@educonnect.edu',
    password: 'Mentor1234!',
    role: 'peer_mentor',
    status: 'active',
    suspensionReason: null,
  },
  {
    key: 'studentPrimary',
    name: 'Ayesha Khan',
    email: 'ayesha.student@educonnect.edu',
    password: 'Student1234!',
    role: 'student',
    status: 'active',
    suspensionReason: null,
  },
  {
    key: 'studentPeer',
    name: 'Omar Farooq',
    email: 'omar.student@educonnect.edu',
    password: 'Student1234!',
    role: 'student',
    status: 'active',
    suspensionReason: null,
  },
  {
    key: 'studentSuspended',
    name: 'Zara Suspended',
    email: 'zara.suspended@educonnect.edu',
    password: 'Student1234!',
    role: 'student',
    status: 'suspended',
    suspensionReason: 'Repeated academic integrity policy violation.',
  },
];

export const DEMO_COMMUNITIES: readonly DemoCommunitySeed[] = [
  {
    key: 'cs201',
    id: DEMO_IDS.communities.cs201,
    code: 'CS-201',
    name: 'Data Structures & Algorithms',
    description:
      'Core undergraduate algorithms course covering balanced trees, graphs, dynamic programming, and asymptotic analysis.',
    status: 'active',
    members: ['admin', 'mentor', 'studentPrimary', 'studentPeer'],
  },
  {
    key: 'cs301',
    id: DEMO_IDS.communities.cs301,
    code: 'CS-301',
    name: 'Database Management Systems',
    description:
      'Relational modeling, SQL query planning, B-Tree and GIN indexing, transactions, and PostgreSQL internals.',
    status: 'active',
    members: ['mentor', 'studentPrimary'],
  },
  {
    key: 'math204',
    id: DEMO_IDS.communities.math204,
    code: 'MATH-204',
    name: 'Linear Algebra & Applications',
    description:
      'Vector spaces, matrix decompositions, eigenvalues, orthogonality, and applications in machine learning.',
    status: 'active',
    members: ['mentor'],
  },
  {
    key: 'cs100Archived',
    id: DEMO_IDS.communities.cs100Archived,
    code: 'CS-100',
    name: 'Legacy Computing Seminar (2024)',
    description: 'Archived seminar community preserved in read-only mode for historical reference.',
    status: 'archived',
    members: ['studentPrimary'],
  },
];

export const DEMO_QUESTIONS: readonly DemoQuestionSeed[] = [
  {
    id: DEMO_IDS.questions.avlVsRedBlack,
    communityKey: 'cs201',
    authorKey: 'studentPrimary',
    title: 'When should we use AVL tree rotations vs Red-Black trees?',
    body: 'Both AVL trees and Red-Black trees guarantee O(log n) search, insertion, and deletion. In practice, how do their height bounds and rotation counts affect read-heavy versus write-heavy workloads?',
    threadState: 'open',
  },
  {
    id: DEMO_IDS.questions.dijkstraNegative,
    communityKey: 'cs201',
    authorKey: 'studentPeer',
    title: "How does Dijkstra's algorithm handle graphs with negative edge weights?",
    body: 'Our lab asks why the greedy priority-queue relaxation in Dijkstra can produce wrong shortest-path distances when negative edge weights exist, and when we must switch to Bellman-Ford.',
    threadState: 'open',
  },
  {
    id: DEMO_IDS.questions.sortingSummaryClosed,
    communityKey: 'cs201',
    authorKey: 'mentor',
    title: 'Big-O complexity summary for midterm sorting algorithms',
    body: 'Reference thread comparing worst-case time complexity, auxiliary space, and stability across Merge Sort, Quick Sort, Heap Sort, and Timsort for the midterm exam.',
    threadState: 'closed',
  },
  {
    id: DEMO_IDS.questions.btreeVsGin,
    communityKey: 'cs301',
    authorKey: 'studentPrimary',
    title: 'How do B-Tree indexes differ from GIN indexes in PostgreSQL?',
    body: 'For our database project we need both range queries on timestamps and full-text search over tsvector columns. Why is GIN preferred over B-Tree for inverted full-text search?',
    threadState: 'open',
  },
  {
    id: DEMO_IDS.questions.eigenvaluesPca,
    communityKey: 'math204',
    authorKey: 'mentor',
    title: 'Geometric intuition behind eigenvalues and eigenvectors in PCA',
    body: 'How do the eigenvectors of the sample covariance matrix correspond to the orthogonal principal components that maximize projected variance?',
    threadState: 'open',
  },
  {
    id: DEMO_IDS.questions.archivedSeminarLocked,
    communityKey: 'cs100Archived',
    authorKey: 'studentPrimary',
    title: 'Archive: Final project submission guidelines for 2024 seminar',
    body: 'Historical submission checklist and rubric from the 2024 seminar. Kept locked in this archived community for read-only reference.',
    threadState: 'locked',
  },
];

export const DEMO_ANSWERS: readonly DemoAnswerSeed[] = [
  {
    id: DEMO_IDS.answers.avlMentorAccepted,
    questionId: DEMO_IDS.questions.avlVsRedBlack,
    communityKey: 'cs201',
    authorKey: 'mentor',
    body: 'AVL trees enforce a strict balance factor (|height(left) - height(right)| <= 1), keeping height closer to 1.44 log2(n) and giving faster lookups for read-heavy workloads. Red-Black trees allow height up to 2 log2(n + 1) but require at most 2 rotations on insert and 3 on delete, making them faster for write-heavy maps like C++ std::map and Java TreeMap.',
    accepted: true,
  },
  {
    id: DEMO_IDS.answers.avlPeerBenchmarks,
    questionId: DEMO_IDS.questions.avlVsRedBlack,
    communityKey: 'cs201',
    authorKey: 'studentPeer',
    body: 'In our Lab 4 benchmarks with 500k keys, AVL was roughly 8% faster on pure lookups while Red-Black was noticeably faster when deletions exceeded 30% of operations because fewer rebalancing rotations touched parent pointers.',
    accepted: false,
  },
  {
    id: DEMO_IDS.answers.sortingStudentStability,
    questionId: DEMO_IDS.questions.sortingSummaryClosed,
    communityKey: 'cs201',
    authorKey: 'studentPrimary',
    body: 'Quick reminder on stability: Merge Sort and Timsort are stable (O(n log n) worst case, O(n) extra space), whereas standard in-place Quick Sort and Heap Sort are not stable.',
    accepted: false,
  },
  {
    id: DEMO_IDS.answers.btreeMentorAccepted,
    questionId: DEMO_IDS.questions.btreeVsGin,
    communityKey: 'cs301',
    authorKey: 'mentor',
    body: 'B-Tree indexes store a single scalar key per row in sorted order, which excels at equality and range predicates (=, <, >, BETWEEN). GIN (Generalized Inverted Index) maps each lexeme or array element to a posting list of matching row TIDs, making it ideal for PostgreSQL tsvector full-text search and JSONB containment queries.',
    accepted: true,
  },
];

export const DEMO_COMMENTS: readonly DemoCommentSeed[] = [
  {
    id: DEMO_IDS.comments.avlQuestionClarification,
    parentId: DEMO_IDS.questions.avlVsRedBlack,
    communityKey: 'cs201',
    authorKey: 'studentPeer',
    body: 'Are we comparing single vs double rotations (LL/RR vs LR/RL) specifically for Lab 4?',
  },
  {
    id: DEMO_IDS.comments.avlAcceptedFollowup,
    parentId: DEMO_IDS.answers.avlMentorAccepted,
    communityKey: 'cs201',
    authorKey: 'studentPrimary',
    body: 'That std::map and TreeMap distinction makes it crystal clear—thank you!',
  },
  {
    id: DEMO_IDS.comments.sortingClosedNote,
    parentId: DEMO_IDS.questions.sortingSummaryClosed,
    communityKey: 'cs201',
    authorKey: 'studentPeer',
    body: 'Thanks for compiling this summary; comments remain open for quick exam clarifications.',
  },
];

export const DEMO_VOTES: readonly DemoVoteSeed[] = [
  { answerId: DEMO_IDS.answers.avlMentorAccepted, voterKey: 'studentPrimary', value: 1 },
  { answerId: DEMO_IDS.answers.avlMentorAccepted, voterKey: 'studentPeer', value: 1 },
  { answerId: DEMO_IDS.answers.avlPeerBenchmarks, voterKey: 'mentor', value: 1 },
  { answerId: DEMO_IDS.answers.sortingStudentStability, voterKey: 'mentor', value: 1 },
  { answerId: DEMO_IDS.answers.btreeMentorAccepted, voterKey: 'studentPrimary', value: 1 },
];

export const DEMO_RESOURCES: readonly DemoResourceSeed[] = [
  {
    id: DEMO_IDS.resources.cs201TreesPdf,
    communityKey: 'cs201',
    authorKey: 'mentor',
    title: 'CS-201 Balanced Trees & Rotations Study Guide',
    description:
      'Concise study guide covering AVL LL/RR/LR/RL rotations, Red-Black invariants, and asymptotic search bounds.',
    status: 'published',
    file: {
      id: DEMO_IDS.storedFiles.cs201TreesPdf,
      originalName: 'cs201-balanced-trees-guide.pdf',
      mimeType: 'application/pdf',
      buildBuffer: () =>
        buildSamplePdfBuffer(
          'CS-201: Balanced Trees & Rotations Study Guide',
          'AVL height <= 1.44 log2(n); Red-Black height <= 2 log2(n+1); rotations preserve BST order.',
        ),
    },
  },
  {
    id: DEMO_IDS.resources.cs201GraphsTxt,
    communityKey: 'cs201',
    authorKey: 'studentPrimary',
    title: 'Graph Algorithms Quick Revision Cheat Sheet',
    description:
      'Plain-text revision sheet summarizing BFS, DFS, Dijkstra, Bellman-Ford, and topological sorting complexities.',
    status: 'published',
    file: {
      id: DEMO_IDS.storedFiles.cs201GraphsTxt,
      originalName: 'cs201-graph-algorithms-cheatsheet.txt',
      mimeType: 'text/plain',
      buildBuffer: () =>
        Buffer.from(
          [
            'CS-201 Graph Algorithms Quick Revision Cheat Sheet',
            '==================================================',
            '- BFS / DFS: O(V + E)',
            '- Dijkstra (non-negative weights, binary heap): O((V + E) log V)',
            '- Bellman-Ford (handles negative edges & detects negative cycles): O(V * E)',
            '- Topological Sort (DAG via Kahn or DFS): O(V + E)',
            '',
          ].join('\n'),
          'utf8',
        ),
    },
  },
  {
    id: DEMO_IDS.resources.cs201RotationPng,
    communityKey: 'cs201',
    authorKey: 'studentPeer',
    title: 'AVL Left-Right Double Rotation Diagram',
    description:
      'Visual diagram showing pointer reassignments during an AVL Left-Right (LR) double rotation.',
    status: 'published',
    file: {
      id: DEMO_IDS.storedFiles.cs201RotationPng,
      originalName: 'avl-lr-rotation-diagram.png',
      mimeType: 'image/png',
      buildBuffer: buildSamplePngBuffer,
    },
  },
  {
    id: DEMO_IDS.resources.cs301PostgresPdf,
    communityKey: 'cs301',
    authorKey: 'mentor',
    title: 'PostgreSQL Query Tuning & Indexing Notes',
    description:
      'Lecture notes on EXPLAIN ANALYZE, B-Tree vs GIN inverted indexes, partial indexes, and pgvector HNSW search.',
    status: 'published',
    file: {
      id: DEMO_IDS.storedFiles.cs301PostgresPdf,
      originalName: 'cs301-postgres-indexing-notes.pdf',
      mimeType: 'application/pdf',
      buildBuffer: () =>
        buildSamplePdfBuffer(
          'CS-301: PostgreSQL Query Tuning & Indexing Notes',
          'Use B-Tree for scalar ranges, GIN for tsvector/JSONB, and partial HNSW for cosine similarity.',
        ),
    },
  },
  {
    id: DEMO_IDS.resources.cs201DpDraft,
    communityKey: 'cs201',
    authorKey: 'studentPrimary',
    title: 'Dynamic Programming Practice Worksheet (Draft)',
    description:
      'Unpublished Step 1 metadata draft awaiting Step 2 file upload to demonstrate draft privacy and upload retry.',
    status: 'awaiting_file',
  },
];
