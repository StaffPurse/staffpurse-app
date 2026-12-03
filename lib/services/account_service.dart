// ignore_for_file: deprecated_member_use, unused_import, avoid_print, use_build_context_synchronously, unnecessary_brace_in_string_interps
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Tears down the current user's account everywhere we can reach.
///
/// Stellar accounts cannot be deleted on-chain, so we simply remove the
/// local data and sign out. The Stellar public keys remain on-chain but
/// are no longer referenced by the app.
class AccountService {
  final _supabase = Supabase.instance.client;
  static const _storage = FlutterSecureStorage();

  static const _localKeys = [
    'owner_stellar_public_key',
    'owner_stellar_secret_seed',
    'owner_supabase_uid',
  ];

  /// Deletes the account and signs out. Returns null on success.
  Future<String?> deleteAccount() async {
    final supabaseUid = _supabase.auth.currentUser?.id;
    String? warning;

    // 1. Supabase business data (staff, accounts, transactions cascade).
    if (supabaseUid != null) {
      try {
        await _supabase.from('business').delete().eq('owner_id', supabaseUid);
      } catch (e) {
        warning = 'Supabase data could not be fully deleted: $e';
      }
    }

    // 2. Local secure storage.
    for (final key in _localKeys) {
      await _storage.delete(key: key);
    }

    // 3. Sign out.
    await _supabase.auth.signOut();
    return warning;
  }
}