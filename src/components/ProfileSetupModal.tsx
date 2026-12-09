import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
  deleteField,
} from 'firebase/firestore';
import {
  Camera,
  Check,
  Loader2,
  MapPin,
  Plus,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageToRawBase64 } from '../lib/media';
import { requestBrowserLocation } from '../lib/geo';
import {
  MAX_AVATAR_B64_CHARS,
  MAX_BIO_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_INTERESTS,
  PRESET_INTERESTS,
  USERNAME_REGEX,
  type UserProfile,
} from '../types/yesaya';
import { Avatar } from './Avatar';
import { YesayaLogo } from './YesayaLogo';

interface ProfileSetupModalProps {
  firebaseUser: FirebaseUser;
  existingProfile: UserProfile | null;
  isOnboarding: boolean;
  onClose?: () => void;
  onSaved?: (profile: UserProfile) => void;
}

export const ProfileSetupModal: React.FC<ProfileSetupModalProps> = ({
  firebaseUser,
  existingProfile,
  isOnboarding,
  onClose,
  onSaved,
}) => {
  const defaultUsername = (
    existingProfile?.username ||
    firebaseUser.email?.split('@')[0] ||
    firebaseUser.displayName ||
    'yesaya_user'
  )
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const [username, setUsername] = useState(
    existingProfile?.username || (defaultUsername.length >= 3 ? defaultUsername : ''),
  );
  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid' | 'current'
  >(existingProfile ? 'current' : 'idle');

  const [displayName, setDisplayName] = useState(
    existingProfile?.displayName || firebaseUser.displayName?.slice(0, MAX_DISPLAY_NAME_LENGTH) || '',
  );
  const [bio, setBio] = useState(existingProfile?.bio || '');
  const [photoData, setPhotoData] = useState<string | undefined>(existingProfile?.photoData);
  const [interests, setInterests] = useState<string[]>(existingProfile?.interests || []);
  const [customInterest, setCustomInterest] = useState('');
  const [locationName, setLocationName] = useState(existingProfile?.locationName || '');
  const [latitude, setLatitude] = useState<number | undefined>(existingProfile?.latitude);
  const [longitude, setLongitude] = useState<number | undefined>(existingProfile?.longitude);
  const [searchRadiusKm, setSearchRadiusKm] = useState<number>(
    existingProfile?.searchRadiusKm ?? 25,
  );
  const [discoverable, setDiscoverable] = useState<boolean>(
    existingProfile?.discoverable ?? true,
  );

  const [locLoading, setLocLoading] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live @username availability check against usernames/{username}
  useEffect(() => {
    const clean = username.trim().toLowerCase();
    if (!clean) {
      setUsernameStatus('idle');
      return;
    }
    if (!USERNAME_REGEX.test(clean)) {
      setUsernameStatus('invalid');
      return;
    }
    if (existingProfile?.username === clean) {
      setUsernameStatus('current');
      return;
    }

    let cancelled = false;
    setUsernameStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const snap = await getDoc(doc(db, 'usernames', clean));
        if (cancelled) return;
        if (!snap.exists()) {
          setUsernameStatus('available');
        } else {
          const data = snap.data();
          setUsernameStatus(data?.userId === firebaseUser.uid ? 'current' : 'taken');
        }
      } catch (err) {
        if (!cancelled) {
          console.warn('Username check error:', err);
          setUsernameStatus('idle');
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [username, existingProfile?.username, firebaseUser.uid]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPhotoLoading(true);
    try {
      const rawBase64 = await compressImageToRawBase64(file, MAX_AVATAR_B64_CHARS, 512);
      setPhotoData(rawBase64);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setPhotoLoading(false);
      e.target.value = '';
    }
  };

  const toggleInterest = (label: string) => {
    const normalized = label.trim();
    if (!normalized) return;
    const exists = interests.some((i) => i.toLowerCase() === normalized.toLowerCase());
    if (exists) {
      setInterests(interests.filter((i) => i.toLowerCase() !== normalized.toLowerCase()));
    } else if (interests.length < MAX_INTERESTS) {
      setInterests([...interests, normalized]);
    }
  };

  const handleAddCustomInterest = () => {
    const trimmed = customInterest.trim();
    if (!trimmed) return;
    if (interests.length >= MAX_INTERESTS) {
      setError(`You can choose up to ${MAX_INTERESTS} interests.`);
      return;
    }
    if (!interests.some((i) => i.toLowerCase() === trimmed.toLowerCase())) {
      setInterests([...interests, trimmed.slice(0, 32)]);
    }
    setCustomInterest('');
  };

  const handleUseBrowserLocation = async () => {
    setError(null);
    setLocLoading(true);
    try {
      const coords = await requestBrowserLocation();
      setLatitude(coords.latitude);
      setLongitude(coords.longitude);
      if (!locationName.trim()) {
        setLocationName('Near me');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to detect browser location.');
    } finally {
      setLocLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUsername = username.trim().toLowerCase();
    if (!USERNAME_REGEX.test(cleanUsername)) {
      setError('Username must be 3–24 characters using lowercase letters, numbers, or underscores.');
      return;
    }
    if (usernameStatus === 'taken') {
      setError('That @username is already taken. Please pick another.');
      return;
    }
    const cleanDisplayName = displayName.trim();
    if (!cleanDisplayName || cleanDisplayName.length > MAX_DISPLAY_NAME_LENGTH) {
      setError(`Display name is required (max ${MAX_DISPLAY_NAME_LENGTH} characters).`);
      return;
    }
    const cleanBio = bio.trim();
    if (cleanBio.length > MAX_BIO_LENGTH) {
      setError(`Bio must be ${MAX_BIO_LENGTH} characters or less.`);
      return;
    }

    const cleanInterests = interests.slice(0, MAX_INTERESTS);
    const cleanInterestsLower = cleanInterests.map((i) => i.toLowerCase());
    const clampedRadius = Math.min(100, Math.max(1, Math.round(searchRadiusKm)));
    const cleanLocationName = locationName.trim().slice(0, 100);

    setSaving(true);
    try {
      // Double check username reservation right before write if changed
      const isUsernameChanged = existingProfile?.username !== cleanUsername;
      if (isUsernameChanged) {
        const checkSnap = await getDoc(doc(db, 'usernames', cleanUsername));
        if (checkSnap.exists() && checkSnap.data()?.userId !== firebaseUser.uid) {
          setUsernameStatus('taken');
          setError('That @username was just claimed. Please choose another.');
          setSaving(false);
          return;
        }
      }

      const batch = writeBatch(db);
      const userRef = doc(db, 'users', firebaseUser.uid);

      const userPayload: Record<string, unknown> = {
        userId: firebaseUser.uid,
        username: cleanUsername,
        displayName: cleanDisplayName,
        bio: cleanBio,
        interests: cleanInterests,
        interestsLower: cleanInterestsLower,
        discoverable,
        locationName: cleanLocationName,
        searchRadiusKm: clampedRadius,
        updatedAt: serverTimestamp(),
      };

      if (!existingProfile) {
        userPayload.createdAt = serverTimestamp();
      }

      if (photoData && photoData.length <= MAX_AVATAR_B64_CHARS) {
        userPayload.photoData = photoData;
      } else if (existingProfile?.photoData && !photoData) {
        userPayload.photoData = deleteField();
      }

      if (typeof latitude === 'number' && typeof longitude === 'number') {
        userPayload.latitude = latitude;
        userPayload.longitude = longitude;
      }

      if (existingProfile) {
        batch.update(userRef, userPayload);
      } else {
        batch.set(userRef, userPayload);
      }

      // Isolate private email in users/{userId}/private/account
      if (firebaseUser.email) {
        const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'account');
        const privatePayload: Record<string, unknown> = {
          userId: firebaseUser.uid,
          email: firebaseUser.email,
          updatedAt: serverTimestamp(),
        };
        if (!existingProfile) {
          privatePayload.createdAt = serverTimestamp();
        }
        batch.set(privateRef, privatePayload, { merge: true });
      }

      // Reserve unique username in usernames/{username}
      if (isUsernameChanged) {
        batch.set(doc(db, 'usernames', cleanUsername), {
          userId: firebaseUser.uid,
          username: cleanUsername,
          createdAt: serverTimestamp(),
        });
        if (existingProfile?.username) {
          batch.delete(doc(db, 'usernames', existingProfile.username));
        }
      }

      await batch.commit();

      const savedProfile: UserProfile = {
        userId: firebaseUser.uid,
        username: cleanUsername,
        displayName: cleanDisplayName,
        bio: cleanBio,
        photoData,
        interests: cleanInterests,
        interestsLower: cleanInterestsLower,
        discoverable,
        latitude,
        longitude,
        locationName: cleanLocationName,
        searchRadiusKm: clampedRadius,
      };
      onSaved?.(savedProfile);
      onClose?.();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`, {
        rethrow: false,
      });
      setError(
        err instanceof Error
          ? err.message
          : 'Could not save profile. Check your permissions and try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={
        isOnboarding
          ? 'min-h-screen bg-[#FFF8F0] dark:bg-[#11100F] py-8 px-4 sm:px-6 flex items-start justify-center'
          : 'fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto'
      }
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl shadow-xl overflow-hidden my-auto">
        <div className="px-6 py-5 border-b border-[#F2E6D8] dark:border-[#2C2724] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <YesayaLogo size={36} />
            <div>
              <h2 className="font-display text-lg font-bold text-[#141414] dark:text-[#F7F2EC]">
                {isOnboarding ? 'Complete your Yesaya profile' : 'Edit Profile'}
              </h2>
              <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                {isOnboarding
                  ? 'Set your @handle, interests, and discovery radius'
                  : 'Changes sync instantly with your Android app'}
              </p>
            </div>
          </div>
          {!isOnboarding && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* Avatar + Name + Username */}
          <div className="flex flex-col sm:flex-row gap-5 items-start sm:items-center">
            <div className="relative shrink-0">
              <Avatar photoData={photoData} name={displayName || username} size="xl" />
              <label className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full solar-gradient text-white flex items-center justify-center shadow-md cursor-pointer hover:opacity-95 transition-opacity">
                {photoLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </label>
            </div>

            <div className="flex-1 w-full space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#5C544E] dark:text-[#A89F97] mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                    Handle (@username)
                  </label>
                  <span className="text-xs font-medium">
                    {usernameStatus === 'checking' && (
                      <span className="text-[#6B625B] flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" /> Checking...
                      </span>
                    )}
                    {usernameStatus === 'available' && (
                      <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Available
                      </span>
                    )}
                    {usernameStatus === 'current' && (
                      <span className="text-[#6B625B] dark:text-[#A89F97]">Current handle</span>
                    )}
                    {usernameStatus === 'taken' && (
                      <span className="text-red-600 dark:text-red-400 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5" /> Already taken
                      </span>
                    )}
                    {usernameStatus === 'invalid' && (
                      <span className="text-amber-600 dark:text-amber-400">
                        3–24 chars: a-z, 0-9, _
                      </span>
                    )}
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono text-[#6B625B]">
                    @
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={username}
                    onChange={(e) =>
                      setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))
                    }
                    placeholder="your_handle"
                    className="w-full pl-8 pr-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm font-mono focus:outline-none focus:border-[#FF5C28]"
                  />
                </div>
              </div>
            </div>

            {photoData && (
              <button
                type="button"
                onClick={() => setPhotoData(undefined)}
                className="text-xs font-medium text-[#6B625B] hover:text-red-600 flex items-center gap-1 cursor-pointer self-start sm:self-center"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove photo
              </button>
            )}
          </div>

          {/* Bio */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                Bio
              </label>
              <span className="text-xs font-mono tabular-nums text-[#6B625B]">
                {bio.length}/{MAX_BIO_LENGTH}
              </span>
            </div>
            <textarea
              rows={2}
              maxLength={MAX_BIO_LENGTH}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Share what you're into, building, or exploring..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28] resize-none"
            />
          </div>

          {/* Interests */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                Interests ({interests.length}/{MAX_INTERESTS})
              </label>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                maxLength={32}
                value={customInterest}
                onChange={(e) => setCustomInterest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomInterest();
                  }
                }}
                placeholder="Add custom interest (e.g. Pottery, Indie Games)"
                className="flex-1 px-3.5 py-2 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
              />
              <button
                type="button"
                onClick={handleAddCustomInterest}
                className="px-4 py-2 rounded-xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#B9380E] dark:text-[#FF9D78] text-xs font-semibold flex items-center gap-1 hover:opacity-90 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" /> Add
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {Array.from(new Set([...interests, ...PRESET_INTERESTS])).map((item) => {
                const selected = interests.some(
                  (i) => i.toLowerCase() === item.toLowerCase(),
                );
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleInterest(item)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? 'solar-gradient text-white shadow-xs'
                        : 'bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-[#5C544E] dark:text-[#B5ABA2] hover:border-[#FF5C28]'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Location & Discovery */}
          <div className="p-4 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#F2E6D8] dark:border-[#2C2724] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold">Location & Discovery</div>
                <div className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                  Coordinates are rounded (~1 km) for privacy
                </div>
              </div>
              <button
                type="button"
                onClick={handleUseBrowserLocation}
                disabled={locLoading}
                className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] hover:border-[#FF5C28] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {locLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF5C28]" />
                ) : (
                  <MapPin className="w-3.5 h-3.5 text-[#FF5C28]" />
                )}
                <span>{latitude !== undefined ? 'Refresh GPS (~1km)' : 'Use Current Location'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#5C544E] dark:text-[#A89F97] mb-1">
                  City / Area Name
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={locationName}
                  onChange={(e) => setLocationName(e.target.value)}
                  placeholder="e.g. Harare, Cape Town, Austin"
                  className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                    Default Search Radius
                  </label>
                  <span className="text-xs font-mono tabular-nums font-semibold text-[#FF5C28]">
                    {searchRadiusKm} km
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={searchRadiusKm}
                  onChange={(e) => setSearchRadiusKm(Number(e.target.value))}
                  className="w-full accent-[#FF5C28] cursor-pointer mt-2"
                />
              </div>
            </div>

            {typeof latitude === 'number' && typeof longitude === 'number' && (
              <div className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97]">
                Approx. coordinates saved: {latitude.toFixed(2)}, {longitude.toFixed(2)}
              </div>
            )}

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
              <div>
                <div className="text-sm font-semibold">Discoverable on Yesaya</div>
                <div className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                  Allow nearby people with shared interests to find and send you Link requests
                </div>
              </div>
              <input
                type="checkbox"
                checked={discoverable}
                onChange={(e) => setDiscoverable(e.target.checked)}
                className="w-5 h-5 accent-[#FF5C28] rounded cursor-pointer"
              />
            </label>
          </div>

          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            {!isOnboarding && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-sm font-semibold hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving || usernameStatus === 'taken' || usernameStatus === 'invalid'}
              className="px-6 py-2.5 rounded-xl solar-gradient text-white text-sm font-semibold shadow-sm hover:opacity-95 transition-opacity disabled:opacity-60 flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isOnboarding ? 'Save & Enter Yesaya' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
