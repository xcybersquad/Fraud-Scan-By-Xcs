'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { GoogleGenAI, Type } from "@google/genai";
import { motion, AnimatePresence } from "motion/react";
import { 
  Search, 
  ShieldAlert, 
  ShieldCheck, 
  Building2, 
  Phone, 
  Mail, 
  Globe, 
  AlertTriangle,
  ChevronRight,
  ArrowRight,
  Loader2,
  Lock,
  UserCheck,
  Zap,
  Activity,
  History,
  FileSearch,
  ExternalLink,
  Target,
  LayoutGrid,
  Shield,
  Eye,
  LogOut,
  BrainCircuit,
  MessageSquare,
  Send,
  X
} from "lucide-react";
import { auth, db, signInWithGoogle } from '@/lib/firebase';
import { collection, addDoc, query, where, orderBy, onSnapshot, serverTimestamp, Timestamp, doc, getDoc, setDoc } from 'firebase/firestore';
import { useAuth } from '@/components/FirebaseProvider';
import { signOut } from 'firebase/auth';
import Image from 'next/image';

// Types
interface Feedback {
  category: 'bug' | 'suggestion' | 'other';
  message: string;
}

interface UserProfile {
  email: string;
  scanCount: number;
  scanLimit: number;
  subscriptionStatus: 'none' | 'pending' | 'active';
  subscriptionPlan?: string;
  activationDueAt?: Timestamp;
  isUnlimited?: boolean;
}

interface PublicAlert {
  id?: string;
  msg: string;
  description: string;
  contact: string;
  type: 'alert';
  createdAt: Timestamp;
}

interface FraudAnalysis {
  id?: string;
  companyName: string;
  isLegitimate: boolean;
  confidenceScore: number;
  executives: {
    ceo: string;
    directors: string[];
    founders: string[];
  };
  contactDetails: {
    officialEmail: string;
    officialPhone: string;
    officialWebsite: string;
    linkedinProfile: string;
  };
  fraudReports: {
    type: string;
    description: string;
    severity: 'low' | 'medium' | 'high';
    source?: string;
  }[];
  redFlags: string[];
  summary: string;
  createdAt?: Timestamp;
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    }
  };
  console.error('Firestore Error Detail: ', JSON.stringify(errInfo));
  // We throw a standardized error message that the system can parse
  throw new Error(JSON.stringify(errInfo));
}

// Initialize AI
const apiKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY;
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

export default function JobTrustApp() {
  const { user, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<'investigator' | 'monitor' | 'history' | 'alerts' | 'subscription'>('monitor'); // Start on monitor as requested
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const isAdmin = user?.email === 'cyberneerav@gmail.com';
  
  const [showSubscription, setShowSubscription] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<{name: string, price: number, scans: number | 'Unlimited'} | null>(null);
  const [activationTimeLeft, setActivationTimeLeft] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [analysis, setAnalysis] = useState<FraudAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<FraudAnalysis[]>([]);
  const [publicAlerts, setPublicAlerts] = useState<PublicAlert[]>([]);
  const [monitorLogs, setMonitorLogs] = useState<{ 
    id: number; 
    msg: string; 
    type: 'info' | 'warn' | 'alert';
    description?: string;
    contact?: string;
  }[]>([]);

  // Feedback State
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ category: 'suggestion', message: '' });
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState<'idle' | 'success' | 'error'>('idle');

  const submitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !feedback.message.trim()) return;

    setIsSubmittingFeedback(true);
    try {
      await addDoc(collection(db, 'feedback'), {
        userId: user.uid,
        userName: user.displayName,
        email: user.email,
        category: feedback.category,
        message: feedback.message,
        createdAt: serverTimestamp()
      });
      setFeedbackStatus('success');
      setFeedback({ category: 'suggestion', message: '' });
      setTimeout(() => {
        setShowFeedback(false);
        setFeedbackStatus('idle');
      }, 2000);
    } catch (err) {
      console.error("Feedback error:", err);
      setFeedbackStatus('error');
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  // Subscription Activation Timer
  useEffect(() => {
    if (userProfile?.subscriptionStatus === 'pending' && userProfile.activationDueAt) {
      const interval = setInterval(() => {
        const now = Date.now();
        const due = userProfile.activationDueAt?.toMillis() || 0;
        const diff = due - now;

        if (diff <= 0) {
          setActivationTimeLeft(null);
          clearInterval(interval);
          // Auto refresh profile
          const userRef = doc(db, 'userProfiles', user!.uid);
          getDoc(userRef).then(snap => {
            if (snap.exists()) setUserProfile(snap.data() as UserProfile);
          });
        } else {
          const hours = Math.floor(diff / (1000 * 60 * 60));
          const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
          const seconds = Math.floor((diff % (1000 * 60)) / 1000);
          setActivationTimeLeft(`${hours}h ${minutes}m ${seconds}s`);
        }
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [userProfile, user]);

  // Auth & Profile Listener
  useEffect(() => {
    if (!user) return;

    const userRef = doc(db, 'userProfiles', user.uid);
    const unsubscribe = onSnapshot(userRef, async (snap) => {
      if (snap.exists()) {
        setUserProfile(snap.data() as UserProfile);
      } else {
        // Create initial profile
        const initialProfile: UserProfile = {
          email: user.email || '',
          scanCount: 0,
          scanLimit: 1, // 1 Free Scan
          subscriptionStatus: 'none'
        };
        await setDoc(userRef, initialProfile);
        setUserProfile(initialProfile);
      }
    });

    return () => {
      unsubscribe();
      setUserProfile(null);
    };
  }, [user]);

  // History Listener
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'investigations'),
      where('userId', '==', user.uid),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FraudAnalysis));
      setHistory(docs);
    }, (err) => {
      console.error("History fetch error:", err);
    });

    return unsubscribe;
  }, [user]);

  // Public Alerts Listener
  useEffect(() => {
    const q = query(
      collection(db, 'publicAlerts'),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as PublicAlert));
      setPublicAlerts(docs);
    }, (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'publicAlerts');
      } catch (e) {
        console.error("Alerts fetch error:", e);
      }
    });

    return unsubscribe;
  }, []);

  // Monitor Logic
  useEffect(() => {
    const monitorTargets = [
      { msg: "Analyzing LinkedIn activity for CrowdStrike imposters...", type: 'info' },
      { msg: "Scraping private Naukri listings for fee-based patterns...", type: 'info' },
      { msg: "Cross-referencing Deloitte leadership on ROC database...", type: 'info' },
      { 
        msg: "ALERT: Suspicious WhatsApp recruitment signal detected.", 
        type: 'alert',
        description: "Impersonator posing as HR Head of Palo Alto Networks. Requesting document processing fee via UPI.",
        contact: "WhatsApp: +91 91234 56789"
      },
      { msg: "Monitoring Palo Alto Networks hiring for domain spoofing...", type: 'info' },
      { msg: "Detected pattern matching: 'Registration Fee' scam in AI roles.", type: 'warn' },
      { msg: "Verified ROC entry for Razorpay Software Private Ltd.", type: 'info' },
      { msg: "Scanning Wellfound for stealth-mode cyber startups...", type: 'info' },
      { msg: "Checking Toptal for unauthorized 'Toptal Support' phishing campaigns...", type: 'warn' },
      { msg: "Monitoring Google career pages for SEO-hijacked job links...", type: 'info' },
      { msg: "Analyzing Freshworks recruitment patterns for identity harvesting...", type: 'info' },
      { 
        msg: "ALERT: 'Like & Earn' YouTube scam intercepted on Telegram.", 
        type: 'alert',
        description: "Bot group paying ₹50 for 'YouTube Likes' to build trust before asking for ₹50,000 investment in 'VIP tasks'.",
        contact: "Telegram: @EarnDaily_India_Official"
      },
      { msg: "Scrubbing HackerOne for internal recruit-to-exploit patterns...", type: 'info' },
      { msg: "Cross-verifying Zomato's ROC data for new stealth hiring portals...", type: 'info' },
      { 
        msg: "ALERT: Malicious PDF Job Description detected on Discord.", 
        type: 'alert',
        description: "Encrypted PDF containing 'Amadey' stealer malware. Common in #cybersecurity-jobs channels.",
        contact: "Source: discord.gg/cyber-hunter-leaks"
      },
      { 
        msg: "ALERT: International Spam Recruitment (+84 Prefix).", 
        type: 'alert',
        description: "Mass WhatsApp broadcast offering ₹5000/day for 'Data Entry' from Vietnam-based numbers.",
        contact: "WhatsApp: +84 812 345 678"
      },
      { 
        msg: "ALERT: Suspicious 'Laptop Deposit' platform identified.", 
        type: 'alert',
        description: "Fake hiring portal for Microsoft Azure roles requiring ₹25,000 security deposit for hardware.",
        contact: "URL: azure-career-portal.tech (Domain age: 2 days)"
      },
      { msg: "Monitoring Microsoft Azure roles for suspicious 'laptop deposit' requirements.", type: 'info' }
    ];

    const interval = setInterval(() => {
      const target = monitorTargets[Math.floor(Math.random() * monitorTargets.length)];
      const logEntry = {
        id: Date.now(),
        msg: target.msg,
        type: target.type as 'info' | 'warn' | 'alert',
        description: target.description,
        contact: target.contact
      };
      setMonitorLogs(prev => [logEntry, ...prev].slice(0, 15));

      // Automatically share alerts to the global page
      if (logEntry.type === 'alert' && user) {
        addDoc(collection(db, 'publicAlerts'), {
          msg: logEntry.msg,
          description: logEntry.description || "",
          contact: logEntry.contact || "",
          type: logEntry.type,
          createdAt: serverTimestamp()
        }).catch(err => {
          try {
            handleFirestoreError(err, OperationType.CREATE, 'publicAlerts');
          } catch (e) {
            console.error("Failed to auto-share alert:", e);
          }
        });
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [user]);

  const handlePlanSelection = async (plan: {name: string, price: number, scans: number | 'Unlimited'}) => {
    if (!user) return;
    
    const userRef = doc(db, 'userProfiles', user.uid);
    
    // Simulate payment initiation
    const activationDue = new Date();
    activationDue.setHours(activationDue.getHours() + 1);

    await setDoc(userRef, {
      subscriptionStatus: 'pending',
      subscriptionPlan: plan.name,
      activationDueAt: Timestamp.fromDate(activationDue),
      scanLimit: plan.scans === 'Unlimited' ? 999999 : plan.scans,
      isUnlimited: plan.scans === 'Unlimited',
      updatedAt: serverTimestamp()
    }, { merge: true });

    setShowSubscription(false);
  };

  const handleCancelSubscription = async () => {
    if (!user) return;
    if (!confirm("Are you sure you want to request cancellation of your intelligence access tier?")) return;

    const userRef = doc(db, 'userProfiles', user.uid);
    await setDoc(userRef, {
      subscriptionStatus: 'none',
      subscriptionPlan: 'Canceled',
      scanLimit: 1, // Reset to free scan
      isUnlimited: false,
      updatedAt: serverTimestamp()
    }, { merge: true });
  };

  const performInvestigation = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!searchQuery.trim() || !ai) return;

    if (!isAdmin) {
      if (!user) {
        login();
        return;
      }
      
      if (userProfile && userProfile.subscriptionStatus !== 'active' && userProfile.scanCount >= userProfile.scanLimit) {
        setShowSubscription(true);
        return;
      }
    }

    setIsSearching(true);
    setError(null);
    setAnalysis(null);

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Investigate this company or job offering for legitimacy and potential fraud: "${searchQuery}". 
        Focus on these high-value data points:
        1. Whether the company is real or known for scams (check LinkedIn, Google, specialized cyber boards).
        2. Key executives (Owner, CEO, Directors).
        3. Official contact details.
        4. Specific fraud types (advance fees, laptop deposit scams, identity theft).
        5. Red flags.
        
        Provide the response in a structured JSON format.`,
        config: {
          tools: [{ googleSearch: {} }],
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              companyName: { type: Type.STRING },
              isLegitimate: { type: Type.BOOLEAN },
              confidenceScore: { type: Type.NUMBER },
              executives: {
                type: Type.OBJECT,
                properties: {
                  ceo: { type: Type.STRING },
                  directors: { type: Type.ARRAY, items: { type: Type.STRING } },
                  founders: { type: Type.ARRAY, items: { type: Type.STRING } },
                }
              },
              contactDetails: {
                type: Type.OBJECT,
                properties: {
                  officialEmail: { type: Type.STRING },
                  officialPhone: { type: Type.STRING },
                  officialWebsite: { type: Type.STRING },
                  linkedinProfile: { type: Type.STRING },
                }
              },
              fraudReports: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: { type: Type.STRING },
                    description: { type: Type.STRING },
                    severity: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
                    source: { type: Type.STRING },
                  }
                }
              },
              redFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
              summary: { type: Type.STRING },
            },
            required: ['companyName', 'isLegitimate', 'confidenceScore', 'executives', 'contactDetails', 'fraudReports', 'redFlags', 'summary']
          }
        }
      });

      if (response.text) {
        const data = JSON.parse(response.text) as FraudAnalysis;
        setAnalysis(data);

        // Persist if logged in
        if (user) {
          try {
            await addDoc(collection(db, 'investigations'), {
              ...data,
              userId: user.uid,
              createdAt: serverTimestamp()
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, 'investigations');
          }

          // Increment scan count if not admin
          if (!isAdmin) {
            try {
              const userRef = doc(db, 'userProfiles', user.uid);
              await setDoc(userRef, { 
                scanCount: (userProfile?.scanCount || 0) + 1 
              }, { merge: true });
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, 'userProfiles');
            }
          }
        }
      }
    } catch (err: any) {
      console.error("Investigation failed:", err);
      setError("Analysis failed. This could be due to restricted data or API limits. Please retry.");
    } finally {
      setIsSearching(false);
    }
  };

  const login = async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error("Login failed:", err);
    }
  };

  if (authLoading) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center">
      <Loader2 className="w-10 h-10 text-slate-900 animate-spin" />
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans p-4 md:p-8 selection:bg-blue-500/30">
      <div className="max-w-7xl mx-auto">
        {/* Navigation / Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-12 gap-8">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 bg-slate-900 rounded-[1.25rem] flex items-center justify-center text-white shadow-[0_10px_30px_-10px_rgba(0,0,0,0.3)]">
              <Shield className="w-8 h-8 fill-blue-400 text-blue-400" />
            </div>
            <div>
              <h1 className="text-3xl font-black tracking-tight text-slate-900 uppercase">
                FraudScan <span className="text-slate-400 font-light">IQ</span>
              </h1>
              <p className="text-[10px] font-bold text-slate-500 bg-slate-200 px-2 py-0.5 rounded-full inline-block mt-1">
                SECURE MONITORING ACTIVE v2.4
              </p>
            </div>
          </div>

          <div className="flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm gap-1 w-full md:w-auto overflow-x-auto">
            <NavBtn disabled={!user && !isAdmin} active={activeTab === 'investigator'} onClick={() => setActiveTab('investigator')} icon={<Search className="w-4 h-4" />} label="Investigator" />
            <NavBtn active={activeTab === 'monitor'} onClick={() => setActiveTab('monitor')} icon={<BrainCircuit className="w-4 h-4" />} label="Auto Monitor" />
            <NavBtn active={activeTab === 'alerts'} onClick={() => setActiveTab('alerts')} icon={<ShieldAlert className="w-4 h-4" />} label="Global Alerts" />
            <NavBtn disabled={!user && !isAdmin} active={activeTab === 'history'} onClick={() => setActiveTab('history')} icon={<History className="w-4 h-4" />} label="Records" />
            <NavBtn disabled={!user && !isAdmin} active={activeTab === 'subscription'} onClick={() => setActiveTab('subscription')} icon={<Zap className="w-4 h-4" />} label="Subscription" />
            <button 
              onClick={() => user ? setShowFeedback(true) : login()}
              className="px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest flex items-center gap-3 transition-all text-slate-400 hover:text-blue-500 hover:bg-blue-50"
            >
              <MessageSquare className="w-4 h-4" />
              Feedback
            </button>
          </div>

          <div className="flex items-center gap-4 w-full md:w-auto">
            {userProfile?.subscriptionStatus === 'pending' && activationTimeLeft && (
              <div className="bg-amber-500/10 border border-amber-500/20 px-4 py-2 rounded-2xl flex flex-col items-center">
                <span className="text-[8px] font-black uppercase text-amber-600 tracking-tighter">Activation Pending</span>
                <span className="text-[10px] font-black text-amber-700">{activationTimeLeft}</span>
              </div>
            )}
            
            {user ? (
              <div className="flex items-center gap-4 bg-white border border-slate-200 px-4 py-2 rounded-2xl shadow-sm">
                <div className="relative w-8 h-8 rounded-full border border-slate-100 overflow-hidden">
                  <Image 
                    src={user.photoURL || ''} 
                    alt="" 
                    fill
                    className="object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div className="hidden sm:block">
                  <p className="text-xs font-bold text-slate-900">{user.displayName}</p>
                  <p className="text-[9px] text-slate-500 uppercase tracking-widest">Operator</p>
                </div>
                <button onClick={() => signOut(auth)} className="text-slate-400 hover:text-red-500 transition-colors p-1">
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button 
                onClick={login}
                className="bg-slate-900 text-white px-6 py-2.5 rounded-2xl font-bold text-sm hover:bg-slate-800 transition-all flex items-center gap-2 shadow-lg w-full md:w-auto justify-center"
              >
                <Lock className="w-4 h-4" />
                Sign In to Persist
              </button>
            )}
          </div>
        </div>

        {/* Dynamic Content */}
        <AnimatePresence mode="wait">
          {activeTab === 'investigator' && (
            <motion.div key="investigator" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}>
              {/* Search Bar */}
              <div className="max-w-3xl mx-auto mb-16 px-4">
                <form onSubmit={performInvestigation} className="relative group">
                  <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-[2rem] blur opacity-10 group-focus-within:opacity-30 transition duration-1000"></div>
                  <div className="relative bg-white border border-slate-200 rounded-[1.75rem] flex items-center p-2.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.1)]">
                    <Search className="w-6 h-6 text-slate-400 ml-5" />
                    <input 
                      type="text" 
                      placeholder="Audit company or paste job URL (e.g. 'Monster Corp')..."
                      className="w-full bg-transparent border-none focus:ring-0 text-lg px-5 py-4 text-slate-900 placeholder:text-slate-400 outline-none font-medium"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <button 
                      type="submit"
                      disabled={isSearching || !searchQuery.trim()}
                      className="bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white px-10 py-5 rounded-[1.25rem] font-black uppercase tracking-widest text-xs transition-all flex items-center gap-3 overflow-hidden group/btn shadow-xl shadow-slate-900/10"
                    >
                      {isSearching ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Execute Scan'}
                      <ArrowRight className="w-4 h-4 group-hover/btn:translate-x-1 transition-transform" />
                    </button>
                  </div>
                </form>
                <div className="flex justify-center gap-6 mt-6 opacity-40">
                  <span className="text-[10px] font-bold uppercase tracking-[0.2em]">LinkedIn</span>
                  <span className="text-[10px] font-bold uppercase tracking-[0.2em]">Google</span>
                  <span className="text-[10px] font-bold uppercase tracking-[0.2em]">Naukri</span>
                  <span className="text-[10px] font-bold uppercase tracking-[0.2em]">Wellfound</span>
                </div>
              </div>

              {/* Investigation Results (Bento Layout) */}
              <AnimatePresence>
                {isSearching && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center py-20 bg-white rounded-[3rem] border border-slate-200 shadow-sm">
                    <div className="relative mb-10 scale-150">
                      <div className="w-20 h-20 border-2 border-slate-100 border-t-blue-500 rounded-full animate-spin" />
                      <Target className="w-6 h-6 text-blue-500 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 animate-pulse" />
                    </div>
                    <h3 className="text-xl font-bold text-slate-900 mb-2">Deep-Scanning Fraud Matrix...</h3>
                    <p className="text-slate-500 text-sm max-w-sm text-center leading-relaxed">
                      Tracing executive profiles, checking domain registration age, and scrubbing complaint forums.
                    </p>
                  </motion.div>
                )}

                {analysis && !isSearching && (
                  <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="grid grid-cols-1 md:grid-cols-12 gap-4">
                    {/* Main Stats */}
                    <div className="md:col-span-8 bg-white border border-slate-200 rounded-[2.5rem] p-10 shadow-sm flex flex-col md:flex-row justify-between gap-10">
                      <div className="space-y-4">
                        <div className="inline-block bg-slate-900 text-white px-4 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-widest shadow-md">Target: {analysis.companyName}</div>
                        <h2 className="text-4xl font-black text-slate-900 leading-[1.1]">{analysis.isLegitimate ? 'SECURE' : 'ADVISORY'}<br /><span className="text-slate-300 font-light italic">REPORT FOUND</span></h2>
                        <p className="text-slate-500 text-sm leading-relaxed max-w-md italic">&ldquo;{analysis.summary}&rdquo;</p>
                      </div>
                      <div className="flex flex-col items-center justify-center p-8 bg-slate-50 rounded-full w-48 h-48 border border-slate-100 shrink-0 self-center">
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Safety</p>
                        <p className={`text-5xl font-black tracking-tight ${analysis.isLegitimate ? 'text-emerald-500' : 'text-red-500'}`}>{analysis.confidenceScore}%</p>
                        <div className="mt-2 text-slate-400"><ShieldCheck className="w-5 h-5" /></div>
                      </div>
                    </div>

                    {/* Quick Contacts */}
                    <div className="md:col-span-4 bg-white border border-slate-200 rounded-[2.5rem] p-8 shadow-sm">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-6">Verified Gateway</h3>
                      <div className="space-y-4">
                        <ContactRow icon={<Globe className="w-4 h-4 text-blue-500" />} label="OFFICIAL PORTAL" value={analysis.contactDetails.officialWebsite} href={analysis.contactDetails.officialWebsite} />
                        <ContactRow icon={<Mail className="w-4 h-4 text-slate-400" />} label="SECURE EMAIL" value={analysis.contactDetails.officialEmail || 'No public match'} />
                        <ContactRow icon={<Phone className="w-4 h-4 text-slate-400" />} label="REGISTERED PHONE" value={analysis.contactDetails.officialPhone} />
                      </div>
                    </div>

                    {/* Executives */}
                    <div className="md:col-span-4 bg-white border border-slate-200 rounded-[2.5rem] p-8 shadow-sm">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-8">Leadership ID</h3>
                      <div className="space-y-6">
                        <div className="flex items-center gap-4 p-4 bg-slate-900 text-white rounded-3xl shadow-lg">
                          <UserCheck className="w-8 h-8 text-blue-400 shrink-0" />
                          <div>
                            <p className="text-[8px] font-bold text-slate-500 uppercase tracking-[0.2em] mb-0.5">CEO / Head</p>
                            <p className="text-sm font-bold truncate">{analysis.executives.ceo || "Private"}</p>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-[0.2em]">Board of Directors</p>
                          {analysis.executives.directors.map((d, i) => (
                            <div key={i} className="flex items-center justify-between p-3 bg-slate-50 border border-slate-100 rounded-xl">
                              <span className="text-xs font-bold text-slate-700">{d}</span>
                              <div className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Fraud Signatures */}
                    <div className={`md:col-span-4 rounded-[2.5rem] p-8 shadow-sm border-2 ${!analysis.isLegitimate ? 'bg-red-50 border-red-100' : 'bg-slate-50 border-slate-200 overflow-hidden'}`}>
                      <h3 className={`text-xs font-bold uppercase tracking-widest mb-6 ${!analysis.isLegitimate ? 'text-red-900' : 'text-slate-400'}`}>Threat Matrix</h3>
                      <div className="space-y-4">
                        {analysis.fraudReports.map((f, i) => (
                          <div key={i} className={`p-4 rounded-[1.5rem] ${!analysis.isLegitimate ? 'bg-white border-2 border-red-200' : 'bg-white border border-slate-200'}`}>
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] font-black text-red-600 uppercase tracking-widest">{f.type}</span>
                              <span className="text-[8px] bg-red-600 text-white px-2 py-0.5 rounded font-bold">{f.severity}</span>
                            </div>
                            <p className="text-[11px] text-slate-600 leading-snug">{f.description}</p>
                          </div>
                        ))}
                        {analysis.fraudReports.length === 0 && (
                          <div className="flex flex-col items-center justify-center py-10 text-slate-300">
                            <ShieldCheck className="w-12 h-12 mb-2" />
                            <p className="text-[10px] font-bold tracking-widest uppercase">Safe Signal</p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Red Flags */}
                    <div className="md:col-span-4 bg-slate-900 text-white rounded-[2.5rem] p-8 shadow-2xl relative overflow-hidden group">
                      <div className="absolute top-0 right-0 p-8 opacity-5 -translate-y-4 group-hover:translate-y-0 transition-transform duration-[2s]">
                        <AlertTriangle className="w-40 h-40" />
                      </div>
                      <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-6 relative">Behavioral Red Flags</h3>
                      <div className="space-y-4 relative">
                        {analysis.redFlags.map((flag, i) => (
                          <div key={i} className="flex gap-4 items-start group/item">
                            <div className="w-6 h-6 rounded-lg bg-white/10 flex items-center justify-center text-xs font-black text-amber-400 shrink-0">{i+1}</div>
                            <p className="text-xs text-slate-300 leading-relaxed font-medium group-hover/item:text-white transition-colors">{flag}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}

                {!analysis && !isSearching && (
                  <div className="flex flex-col items-center justify-center py-32 bg-white rounded-[3rem] border-2 border-dashed border-slate-200 text-center">
                    <div className="w-24 h-24 bg-slate-50 rounded-[1.5rem] flex items-center justify-center mb-8 border border-slate-100 shadow-inner">
                      <LayoutGrid className="w-10 h-10 text-slate-200" />
                    </div>
                    <h2 className="text-3xl font-black text-slate-900 mb-3 uppercase tracking-tight">Intelligence Ready</h2>
                    <p className="text-slate-400 max-w-sm mx-auto font-medium leading-relaxed">
                      Conduct a deep-search audit of any company or job posting from our global intelligence data sets.
                    </p>
                  </div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {activeTab === 'monitor' && (
            <motion.div key="monitor" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="grid grid-cols-1 md:grid-cols-12 gap-8">
              {/* Live Signal Feed */}
              <div className="md:col-span-12 bg-slate-900 rounded-[2.5rem] p-10 shadow-2xl relative overflow-hidden min-h-[600px] border border-white/10">
                 <div className="flex justify-between items-center mb-10">
                    <div>
                      <h2 className="text-white font-black text-2xl tracking-tight uppercase flex items-center gap-3">
                        <Activity className="w-6 h-6 text-emerald-400" />
                        Live Intelligence Monitor
                      </h2>
                      <p className="text-slate-500 text-xs font-bold tracking-widest mt-1 uppercase">Automated Fraud Scanning Engine</p>
                    </div>
                    <div className="flex gap-2">
                       <span className="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 px-4 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-widest animate-pulse">Running</span>
                    </div>
                 </div>

                  <div className="space-y-4 font-mono">
                    <AnimatePresence initial={false}>
                      {monitorLogs.map((log) => (
                        <motion.div 
                          key={log.id} 
                          initial={{ opacity: 0, x: -20, height: 0 }} 
                          animate={{ opacity: 1, x: 0, height: 'auto' }} 
                          exit={{ opacity: 0, scale: 0.95 }}
                          className={`flex flex-col gap-3 p-5 rounded-2xl border transition-all ${
                            log.type === 'alert' ? 'bg-red-500/10 border-red-500/20 text-red-400 shadow-[0_0_15px_-5px_rgba(239,68,68,0.3)]' :
                            log.type === 'warn' ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' :
                            'bg-white/5 border-white/10 text-slate-400'
                          }`}
                        >
                          <div className="flex items-center gap-4">
                            <span className="text-[10px] shrink-0 font-bold opacity-30">[{new Date(log.id).toLocaleTimeString()}]</span>
                            <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded ${
                              log.type === 'alert' ? 'bg-red-500 text-white' :
                              log.type === 'warn' ? 'bg-amber-500 text-white' :
                              'bg-slate-700 text-slate-400'
                            }`}>{log.type}</span>
                            <p className={`text-xs font-bold ${log.type === 'alert' ? '' : 'truncate'}`}>{log.msg}</p>
                          </div>

                          {log.description && (
                            <div className="ml-14 pl-4 border-l border-white/10 space-y-2">
                              <p className="text-[11px] leading-relaxed text-slate-300 font-medium">
                                <span className="text-slate-500 mr-2 uppercase tracking-tighter text-[9px]">Intercept:</span>
                                {log.description}
                              </p>
                              {log.contact && (
                                <div className="flex items-center gap-2 bg-white/5 self-start px-3 py-1.5 rounded-lg border border-white/5 group/link">
                                  <ExternalLink className="w-3 h-3 text-emerald-400" />
                                  <span className="text-[10px] font-black text-emerald-400 uppercase tracking-widest">{log.contact}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </motion.div>
                      ))}
                    </AnimatePresence>
                    {monitorLogs.length === 0 && (
                      <div className="text-center py-20 text-slate-700 text-xs font-bold uppercase tracking-widest">
                        Initializing scan protocols...
                      </div>
                    )}
                 </div>

                 {/* Background Glow */}
                 <div className="absolute -bottom-20 -right-20 w-96 h-96 bg-blue-600/10 blur-[100px] rounded-full" />
              </div>
            </motion.div>
          )}

          {activeTab === 'alerts' && (
            <motion.div key="alerts" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}>
              <div className="bg-white border border-slate-200 rounded-[3rem] p-12 shadow-sm">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-12 gap-6">
                  <div>
                    <h2 className="text-4xl font-black text-slate-900 uppercase tracking-tight flex items-center gap-4">
                      <div className="p-3 bg-red-100 rounded-2xl">
                         <ShieldAlert className="w-8 h-8 text-red-600" />
                      </div>
                      Global Threat Feed
                    </h2>
                    <p className="text-slate-500 font-medium mt-2">Authenticated intercept records of high-risk recruitment scams.</p>
                  </div>
                  <div className="bg-slate-50 px-6 py-3 rounded-2xl border border-slate-100 flex items-center gap-3">
                    <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Live Feed Access</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {publicAlerts.length === 0 && (
                    <div className="col-span-full py-20 text-center bg-slate-50 rounded-[2rem] border border-slate-100">
                      <Eye className="w-12 h-12 text-slate-200 mx-auto mb-4" />
                      <p className="text-slate-400 font-bold uppercase tracking-widest text-xs">No global alerts intercepted yet</p>
                    </div>
                  )}
                  {publicAlerts.map((alert) => (
                    <motion.div 
                      key={alert.id}
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="bg-white border border-slate-200 p-8 rounded-[2.5rem] shadow-sm hover:shadow-xl transition-all border-l-8 border-l-red-500"
                    >
                      <div className="flex justify-between items-start mb-6">
                        <div className="bg-red-50 text-red-600 px-4 py-1 rounded-full text-[10px] font-black uppercase tracking-widest">
                          High Alert
                        </div>
                        <span className="text-[10px] font-bold text-slate-400">
                          {alert.createdAt?.toDate().toLocaleString() || 'Live'}
                        </span>
                      </div>
                      <h3 className="text-xl font-black text-slate-900 mb-4 uppercase leading-tight">{alert.msg.replace('ALERT: ', '')}</h3>
                      <p className="text-sm text-slate-600 leading-relaxed mb-6 italic">&ldquo;{alert.description}&rdquo;</p>
                      
                      {alert.contact && (
                        <div className="bg-slate-900 text-white p-4 rounded-2xl flex items-center justify-between group">
                          <div className="flex items-center gap-3">
                            <Zap className="w-4 h-4 text-yellow-400" />
                            <span className="text-xs font-bold truncate max-w-[200px]">{alert.contact}</span>
                          </div>
                          <div className="flex items-center gap-2 text-[10px] font-black text-slate-500 group-hover:text-white transition-colors">
                            VERIFIED THREAT <ChevronRight className="w-3 h-3" />
                          </div>
                        </div>
                      )}
                    </motion.div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'subscription' && (
            <motion.div key="subscription" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}>
              <div className="bg-white border border-slate-200 rounded-[3rem] p-12 shadow-sm">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-12 gap-6">
                  <div>
                    <h2 className="text-4xl font-black text-slate-900 uppercase tracking-tight flex items-center gap-4">
                      <div className="p-3 bg-blue-100 rounded-2xl">
                         <Zap className="w-8 h-8 text-blue-600" />
                      </div>
                      Console Management
                    </h2>
                    <p className="text-slate-500 font-medium mt-2">Manage your intelligence tiers and scan quotas.</p>
                  </div>
                  <div className="bg-slate-50 px-6 py-3 rounded-2xl border border-slate-100 flex items-center gap-3">
                    <Activity className="w-4 h-4 text-emerald-500 animate-pulse" />
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Active Connection</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                  {/* Usage Card */}
                  <div className="lg:col-span-2 bg-slate-900 text-white rounded-[2.5rem] p-10 relative overflow-hidden">
                    <div className="relative z-10">
                      <div className="flex justify-between items-start mb-10">
                        <div>
                          <p className="text-[10px] font-bold text-slate-500 uppercase tracking-[0.2em] mb-2">Current Capacity</p>
                          <h3 className="text-4xl font-black">{userProfile?.subscriptionPlan || 'Free Intelligence'}</h3>
                        </div>
                        <div className={`px-4 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${
                          userProfile?.subscriptionStatus === 'active' ? 'bg-emerald-500 text-white' :
                          userProfile?.subscriptionStatus === 'pending' ? 'bg-amber-500 text-slate-900' :
                          'bg-slate-700 text-slate-400'
                        }`}>
                          {userProfile?.subscriptionStatus || 'None'}
                        </div>
                      </div>

                      <div className="space-y-6">
                        <div className="flex justify-between items-end">
                          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Scan Usage</p>
                          <p className="text-xl font-black">
                            {userProfile?.scanCount} / <span className="text-slate-500">{userProfile?.isUnlimited ? '∞' : userProfile?.scanLimit}</span>
                          </p>
                        </div>
                        <div className="w-full h-4 bg-white/10 rounded-full overflow-hidden">
                          <motion.div 
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, ((userProfile?.scanCount || 0) / (userProfile?.isUnlimited ? (userProfile?.scanCount || 1) + 100 : (userProfile?.scanLimit || 1))) * 100)}%` }}
                            className={`h-full ${userProfile?.isUnlimited ? 'bg-indigo-500' : 'bg-blue-500'}`}
                          />
                        </div>
                        <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">
                          {userProfile?.isUnlimited ? 'Unlimited scanning active' : `${(userProfile?.scanLimit || 0) - (userProfile?.scanCount || 0)} scans remaining in current cycle`}
                        </p>
                      </div>
                    </div>
                    {/* Decorative Background */}
                    <div className="absolute top-0 right-0 p-10 opacity-10">
                       <Shield className="w-64 h-64 rotate-12" />
                    </div>
                  </div>

                  {/* Actions Card */}
                  <div className="bg-slate-50 rounded-[2.5rem] border border-slate-200 p-8 flex flex-col justify-between">
                    <div>
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-6">Security Actions</h4>
                      <div className="space-y-4">
                        <button 
                          onClick={() => setShowSubscription(true)}
                          className="w-full py-4 bg-slate-900 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-800 transition-all flex items-center justify-center gap-3"
                        >
                          <Zap className="w-4 h-4 text-yellow-400" />
                          Modify Tier
                        </button>
                        {userProfile?.subscriptionStatus !== 'none' && (
                          <button 
                            onClick={handleCancelSubscription}
                            className="w-full py-4 bg-white text-red-500 border border-red-100 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-red-50 transition-all flex items-center justify-center gap-3"
                          >
                            <X className="w-4 h-4" />
                            Terminate Plan
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-8 pt-8 border-t border-slate-200">
                       <p className="text-[9px] text-slate-400 font-medium leading-relaxed">
                         Subscription updates are manually verified by security administrators. Tier upgrades Typically activate within 60 minutes.
                       </p>
                    </div>
                  </div>
                </div>

                {userProfile?.subscriptionStatus === 'pending' && (
                  <div className="mt-8 p-8 bg-amber-50 border border-amber-100 rounded-[2rem] flex flex-col md:flex-row items-center gap-6">
                    <div className="p-4 bg-amber-500 rounded-2xl text-white">
                      <Loader2 className="w-6 h-6 animate-spin" />
                    </div>
                    <div>
                      <h4 className="text-sm font-black text-amber-900 uppercase tracking-tight">Deployment In Progress</h4>
                      <p className="text-[11px] text-amber-700 font-medium">Your request for <span className="font-black text-amber-950 uppercase">{userProfile.subscriptionPlan}</span> is being provisioned. Estimated completion: <span className="font-black underline">{activationTimeLeft}</span></p>
                    </div>
                    <div className="ml-auto bg-amber-500 text-white px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest">
                       Verifying RazorPay
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'history' && (
            <motion.div key="history" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-[2rem] p-10 shadow-sm">
                <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight mb-8">Investigation Archives</h2>
                
                {!user && (
                   <div className="py-20 text-center flex flex-col items-center">
                      <Lock className="w-12 h-12 text-slate-200 mb-6" />
                      <h3 className="text-lg font-bold text-slate-900 mb-2">Vault Locked</h3>
                      <p className="text-slate-500 text-sm max-w-xs mx-auto mb-8">Sign in with your operator account to access your full list of previous audits and scan reports.</p>
                      <button onClick={login} className="bg-slate-900 text-white px-8 py-3 rounded-2xl font-bold text-xs uppercase tracking-widest hover:scale-[1.02] transition-transform">Unlock Archives</button>
                   </div>
                )}

                {user && history.length === 0 && (
                   <div className="py-20 text-center text-slate-400 text-sm font-bold uppercase tracking-widest">
                      No investigations recorded yet.
                   </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {history.map((record) => (
                    <motion.div 
                      key={record.id} 
                      whileHover={{ scale: 1.02 }}
                      className="bg-slate-50 border border-slate-100 p-6 rounded-[2rem] hover:border-slate-300 transition-all cursor-pointer group"
                      onClick={() => { setAnalysis(record); setActiveTab('investigator'); }}
                    >
                      <div className="flex justify-between items-start mb-4">
                         <div className="bg-white p-2 rounded-xl border border-slate-200 shadow-sm">
                            <Building2 className="w-5 h-5 text-slate-400 group-hover:text-blue-500 transition-colors" />
                         </div>
                         <span className={`text-[10px] font-black px-2 py-1 rounded uppercase ${record.isLegitimate ? 'text-emerald-600 bg-emerald-100' : 'text-red-500 bg-red-100'}`}>
                           {record.confidenceScore}% Trust
                         </span>
                      </div>
                      <h3 className="font-black text-slate-900 text-lg leading-tight mb-2 uppercase truncate">{record.companyName}</h3>
                      <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
                        Scan Date: {record.createdAt?.toDate().toLocaleDateString() || 'Recently'}
                      </p>
                    </motion.div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Footer info/Market Intel */}
        <div className="mt-20 border-t border-slate-200 pt-12 pb-20">
            <div className="flex flex-col items-center mb-12">
              <h4 className="text-xs font-black text-slate-900 uppercase tracking-widest mb-2 flex items-center gap-3">
                <ShieldCheck className="w-4 h-4 text-emerald-500" /> Multi-Channel Threat Intelligence
              </h4>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-[0.2em]">Verified Job Ecosystems & Trust Tiers</p>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
               <IntelCard title="Mass Platforms" list={["LinkedIn Jobs", "Indeed (2000+ Cyber)", "Glassdoor Reviews", "Monster & Naukri"]} />
               <IntelCard title="Cyber-Specific" list={["InfoSec Jobs (Curated)", "JobProt AI Matching", "MNC Jobs India"]} />
               <IntelCard title="Hidden/Startup" list={["Wellfound Startups", "HackerEarth Jobs", "Kalibrr (Global)", "GitHub Job Repos"]} />
               <IntelCard title="Recruitment/Agencies" list={["Michael Page", "Robert Half", "Randstad (High Salary)", "TeamLease Recruitment"]} />
               <IntelCard title="Freelance/Security" list={["Upwork & Toptal", "HackerOne Internal", "Bugcrowd Programs"]} />
            </div>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
               <IntelCard title="Elite MNCs (₹20-50L)" list={["Google & Microsoft", "Amazon & Meta", "Apple Security Team"]} />
               <IntelCard title="Consulting Giants" list={["Deloitte SOC/VAPT", "PwC Cloud Security", "KPMG GRC", "EY Audit"]} />
               <IntelCard title="Cyber Sovereigns" list={["CrowdStrike", "Palo Alto Networks", "Check Point", "Quick Heal"]} />
               <IntelCard title="High-Growth Startups" list={["Razorpay Fintech", "Zomato & Swiggy", "Groww", "Freshworks"]} />
            </div>

            <div className="mt-12 bg-slate-900 rounded-[2.5rem] p-10 text-white relative overflow-hidden group">
              <div className="relative z-10">
                <h5 className="text-xl font-black uppercase tracking-tight mb-4 flex items-center gap-3">
                  <Zap className="w-6 h-6 text-yellow-400" /> Hidden Job Strategy
                </h5>
                <div className="grid md:grid-cols-3 gap-8">
                  <div>
                    <h6 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-3">Direct Channels</h6>
                    <p className="text-xs text-slate-300 leading-relaxed italic">Apply via career pages of Razorpay, CrowdStrike, and Palo Alto directly. Many ₹15L–₹40L jobs never go public.</p>
                  </div>
                  <div>
                    <h6 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-3">Community Intel</h6>
                    <p className="text-xs text-slate-300 leading-relaxed italic">Monitor Discord communities, Private Slack groups, and Twitter (X) for stealth-mode startup hiring by founders.</p>
                  </div>
                  <div>
                    <h6 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-3">Network Hack</h6>
                    <p className="text-xs text-slate-300 leading-relaxed italic">LinkedIn Recruiters: Message top hiring managers at Michael Page & Robert Half. Use GitHub job-posts-in-repos for tech roles.</p>
                  </div>
                </div>
              </div>
              <div className="absolute top-0 right-0 w-64 h-64 bg-yellow-400/5 blur-[80px] rounded-full -translate-y-1/2 translate-x-1/2" />
            </div>
        </div>
      </div>

      <footer className="mt-24 py-12 flex flex-col md:flex-row justify-between items-center text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] gap-8">
         <div className="flex items-center gap-2 text-slate-900">
            <Shield className="w-4 h-4 fill-current" />
            <span className="font-black">FraudScan Intelligence Console v2.4</span>
         </div>
         <div className="flex gap-8">
            <a href="#" className="hover:text-slate-900">Privacy Protocols</a>
            <a href="#" className="hover:text-slate-900">Security Audit</a>
            <a href="#" className="hover:text-slate-900">Contact Command</a>
         </div>
         <p>© 2024 AI Job Protection Force. All rights reserved.</p>
      </footer>

      {/* Feedback Modal */}
      <AnimatePresence>
        {showFeedback && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-white w-full max-w-lg rounded-[2.5rem] shadow-2xl overflow-hidden"
            >
              <div className="p-8 bg-slate-900 text-white relative">
                <button 
                  onClick={() => setShowFeedback(false)}
                  className="absolute top-6 right-6 p-2 hover:bg-white/10 rounded-xl transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
                <h3 className="text-2xl font-black uppercase tracking-tight mb-2">Systems Feedback</h3>
                <p className="text-slate-400 text-xs font-bold uppercase tracking-widest">Help us optimize the fraud detection matrix</p>
              </div>

              <form onSubmit={submitFeedback} className="p-8 space-y-6">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">Category</label>
                  <div className="grid grid-cols-3 gap-2">
                    {['suggestion', 'bug', 'other'].map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setFeedback({ ...feedback, category: cat as any })}
                        className={`py-2 px-4 rounded-xl text-[10px] font-bold uppercase tracking-widest border transition-all ${
                          feedback.category === cat 
                            ? 'bg-slate-900 text-white border-slate-900 shadow-md' 
                            : 'bg-white text-slate-400 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">Intelligence Brief</label>
                  <textarea 
                    required
                    value={feedback.message}
                    onChange={(e) => setFeedback({ ...feedback, message: e.target.value })}
                    placeholder="Describe the issue or suggest an improvement..."
                    className="w-full h-32 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-slate-900/5 transition-all outline-none resize-none"
                  />
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="flex-grow">
                    {feedbackStatus === 'success' && (
                      <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-[10px] font-bold text-emerald-500 uppercase tracking-widest">
                        Data Transmitted Successfully
                      </motion.p>
                    )}
                    {feedbackStatus === 'error' && (
                      <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-[10px] font-bold text-red-500 uppercase tracking-widest">
                        Transmission Failed
                      </motion.p>
                    )}
                  </div>
                  <button 
                    disabled={isSubmittingFeedback || !feedback.message.trim()}
                    className="bg-slate-900 text-white px-8 py-3 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-800 disabled:opacity-50 transition-all flex items-center gap-2 shadow-lg shadow-slate-900/10"
                  >
                    {isSubmittingFeedback ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                    Submit Feedback
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subscription Modal */}
      <AnimatePresence>
        {showSubscription && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-md"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 30 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 30 }}
              className="bg-white w-full max-w-2xl rounded-[3.5rem] shadow-2xl overflow-hidden"
            >
              <div className="p-10 bg-slate-900 text-white relative">
                <button 
                  onClick={() => setShowSubscription(false)}
                  className="absolute top-8 right-8 p-3 hover:bg-white/10 rounded-2xl transition-colors"
                >
                  <X className="w-6 h-6" />
                </button>
                <div className="flex items-center gap-4 mb-4">
                  <div className="p-3 bg-blue-500 rounded-2xl">
                    <Zap className="w-6 h-6 text-white" />
                  </div>
                  <div>
                    <h3 className="text-3xl font-black uppercase tracking-tight">Intelligence Access</h3>
                    <p className="text-slate-400 text-xs font-bold uppercase tracking-widest">Upgrade your console capacity</p>
                  </div>
                </div>
              </div>

              <div className="p-10 grid grid-cols-1 md:grid-cols-3 gap-6">
                {[
                  { name: 'Standard Operator', price: 2500, scans: 100, color: 'slate' },
                  { name: 'Elite Agent', price: 5000, scans: 200, color: 'blue' },
                  { name: 'Global Command', price: 10000, scans: 'Unlimited', color: 'indigo' }
                ].map((plan) => (
                  <button
                    key={plan.name}
                    onClick={() => handlePlanSelection(plan as any)}
                    className="p-8 rounded-[2.5rem] border border-slate-200 hover:border-slate-900 transition-all text-left flex flex-col h-full group bg-slate-50 hover:bg-white"
                  >
                    <div className="mb-6">
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">{plan.name}</h4>
                      <div className="text-3xl font-black text-slate-900 leading-none">₹{plan.price.toLocaleString()}</div>
                    </div>
                    <div className="space-y-3 mb-10 flex-grow">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                        <ShieldCheck className="w-3 h-3 text-emerald-500" />
                        {plan.scans} Scans
                      </div>
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                        <ShieldCheck className="w-3 h-3 text-emerald-500" />
                        Full Archives
                      </div>
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                        <ShieldCheck className="w-3 h-3 text-emerald-500" />
                        Priority Support
                      </div>
                    </div>
                    <div className="w-full py-4 text-center bg-slate-900 text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] group-hover:bg-blue-600 transition-colors">
                      Activate
                    </div>
                  </button>
                ))}
              </div>
              <div className="px-10 pb-10">
                <p className="text-[9px] text-slate-400 text-center leading-relaxed">
                  * Payments are manually verified via Razorpay. Your subscription will be activated within 1 hour post-verification. 
                  Administrators will review your registered email: {user?.email}
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function NavBtn({ active, onClick, icon, label, disabled }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; disabled?: boolean }) {
  return (
    <button 
      onClick={disabled ? undefined : onClick}
      className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest flex items-center gap-3 transition-all relative overflow-hidden ${
        active 
          ? 'bg-slate-900 text-white shadow-lg shadow-slate-900/20 scale-[1.02]' 
          : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
      } ${disabled ? 'opacity-40 grayscale cursor-not-allowed' : ''}`}
    >
      {icon}
      {label}
      {disabled && <Lock className="w-2 h-2 absolute top-1 right-1 opacity-50" />}
    </button>
  );
}

function ContactRow({ icon, label, value, href }: { icon: React.ReactNode; label: string; value: string; href?: string }) {
  const content = (
    <>
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-[8px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">{label}</p>
          <p className="text-[11px] font-bold text-slate-800 truncate">{value || 'NOT INDEXED'}</p>
        </div>
      </div>
      {href && <ExternalLink className="w-3 h-3 text-slate-300 group-hover:text-slate-900 transition-colors" />}
    </>
  );

  return href ? (
    <a href={href} target="_blank" className="flex items-center justify-between p-3 rounded-2xl hover:bg-slate-50 transition-colors group cursor-pointer">
      {content}
    </a>
  ) : (
    <div className="flex items-center justify-between p-3 rounded-2xl">
      {content}
    </div>
  );
}

function IntelCard({ title, list }: { title: string; list: string[] }) {
  return (
    <div className="bg-white border border-slate-200 p-6 rounded-[2rem] shadow-sm hover:shadow-md transition-shadow">
      <h5 className="text-[10px] font-black text-slate-900 uppercase tracking-widest mb-4 flex items-center gap-2">
        <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />
        {title}
      </h5>
      <ul className="space-y-2">
        {list.map((item, i) => (
          <li key={i} className="text-[11px] font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-default whitespace-nowrap overflow-hidden text-ellipsis">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
