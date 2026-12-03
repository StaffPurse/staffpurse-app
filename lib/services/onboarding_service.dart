// ignore_for_file: deprecated_member_use, unused_import, avoid_print, use_build_context_synchronously, unnecessary_brace_in_string_interps
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'stellar_service.dart';
import 'crash_log.dart';

class OnboardingService {
  final _supabase = Supabase.instance.client;
  static const _storage = FlutterSecureStorage();
  final _stellar = StellarService();

  static bool _isDuplicateError(Object e) {
    final raw = e.toString().toLowerCase();
    return raw.contains('409') ||
        raw.contains('already exists') ||
        raw.contains('23505') ||
        raw.contains('duplicate');
  }

  /// Creates a Stellar account for the user and saves the business mapping.
  Future<Map<String, String>> setupProfileAndWallet({
    required String firstName,
    required String lastName,
    required String email,
    required String phoneNumber,
    required String businessName,
  }) async {
    try {
      final userId = _supabase.auth.currentUser!.id;

      // 1. Generate Stellar keypair
      final keypair = _stellar.generateKeypair();
      final publicKey = keypair.accountId;
      final secretSeed = keypair.secretSeed;

      await CrashLog.write('onboarding: generated Stellar keypair ($publicKey)');

      // 2. Fund via Friendbot (testnet)
      final funded = await _stellar.fundAccount(publicKey);
      if (!funded) {
        throw Exception('Failed to fund Stellar account via Friendbot');
      }
      await CrashLog.write('onboarding: account funded via Friendbot');

      // 3. Store secret seed in secure storage
      await _storage.write(key: 'owner_stellar_secret_seed', value: secretSeed);
      await _storage.write(key: 'owner_stellar_public_key', value: publicKey);

      // 4. Save Business mapping to Supabase
      try {
        await _supabase.from('business').insert({
          'owner_id': userId,
          'owner_stellar_public_key': publicKey,
          'name': businessName,
        });
      } catch (e) {
        if (!_isDuplicateError(e)) rethrow;
        // Update existing row
        await _supabase.from('business').update({
          'owner_stellar_public_key': publicKey,
          'name': businessName,
        }).eq('owner_id', userId);
        await CrashLog.write('onboarding: updated existing business row');
      }
      await CrashLog.write('onboarding: business row saved');

      return {
        'stellarPublicKey': publicKey,
        'stellarSecretSeed': secretSeed,
      };
    } catch (e) {
      await CrashLog.write('onboarding: FAILED -> $e');
      throw Exception('Setup failed: $e');
    }
  }
}