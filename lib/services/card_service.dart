// ignore_for_file: deprecated_member_use, unused_import, avoid_print, use_build_context_synchronously, unnecessary_brace_in_string_interps
import 'package:supabase_flutter/supabase_flutter.dart';
import 'stellar_service.dart';

class CardService {
  final _supabase = Supabase.instance.client;
  final _stellar = StellarService();

  /// Adds a staff member and creates a Stellar account for them.
  Future<void> addStaffAndCreateAccount({
    required String businessId,
    required String staffName,
    required String staffPhone,
  }) async {
    try {
      // 1. Create StaffMember in DB
      final staffResponse = await _supabase.from('staff_member').insert({
        'business_id': businessId,
        'name': staffName,
        'phone_number': staffPhone,
      }).select('id').single();
      final staffId = staffResponse['id'];

      // 2. Generate Stellar keypair
      final keypair = _stellar.generateKeypair();
      final publicKey = keypair.accountId;

      // 3. Fund via Friendbot (testnet)
      final funded = await _stellar.fundAccount(publicKey);
      if (!funded) {
        // Rollback DB
        await _supabase.from('staff_member').delete().eq('id', staffId);
        throw Exception('Failed to fund Stellar account via Friendbot');
      }

      // 4. Store Stellar public key in staff_member
      await _supabase.from('staff_member').update({
        'stellar_public_key': publicKey,
      }).eq('id', staffId);

      // 5. Create account_assignment
      await _supabase.from('card_assignment').insert({
        'staff_member_id': staffId,
        'stellar_account_id': publicKey,
        'status': 'active',
      });

      // NOTE: this method currently discards `keypair.secretSeed`, so the new
      // account has no recoverable signing key. That is a known gap, not a
      // decision: the seed must be handed back to the caller and put in device
      // secure storage (and deliberately never in the database).

    } catch (e) {
      throw Exception('Failed to create staff account: $e');
    }
  }

  /// Syncs transactions from Horizon for a staff member's Stellar account.
  Future<void> syncTransactions({
    required String cardAssignmentId,
    required String stellarPublicKey,
  }) async {
    try {
      final payments = await _stellar.getPayments(stellarPublicKey);

      for (final tx in payments) {
        // Only record payments sent FROM the staff account (spending)
        if (tx['from'] != stellarPublicKey) continue;

        final majorAmount = double.tryParse(tx['amount']?.toString() ?? '0') ?? 0.0;
        final koboAmount = (majorAmount * 100).toInt();

        final txHash = tx['transaction_hash'] ?? tx['id'];
        final occurredAt = tx['created_at'] ?? DateTime.now().toIso8601String();

        await _supabase.from('transaction_cache').upsert({
          'card_assignment_id': cardAssignmentId,
          'stellar_transaction_hash': txHash,
          'amount_ngn': koboAmount,
          'description': 'Stellar payment to ${tx['to']?.toString().substring(0, 8) ?? 'unknown'}...',
          'occurred_at': occurredAt,
          'synced_at': DateTime.now().toIso8601String(),
        }, onConflict: 'stellar_transaction_hash');
      }
    } catch (e) {
      throw Exception('Failed to sync transactions: $e');
    }
  }

  /// Removes a staff member (marks as removed in DB).
  Future<void> removeStaff({
    required String staffId,
    required String cardAssignmentId,
  }) async {
    try {
      // 1. Mark staff member as removed in DB
      await _supabase.from('staff_member').update({
        'status': 'removed',
      }).eq('id', staffId);

      // 2. Mark assignment as revoked locally
      await _supabase.from('card_assignment').update({
        'status': 'revoked',
      }).eq('id', cardAssignmentId);

    } catch (e) {
      throw Exception('Failed to remove staff: $e');
    }
  }
}