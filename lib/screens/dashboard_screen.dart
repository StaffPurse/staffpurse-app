// ignore_for_file: deprecated_member_use, unused_import, avoid_print, use_build_context_synchronously, unnecessary_brace_in_string_interps
import 'fund_wallet_screen.dart';
import '../services/stellar_service.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:shimmer/shimmer.dart';
import 'dart:convert';
import '../env.dart';

import 'card_issuance_screen.dart';
import 'card_management_screen.dart';
import 'landing_screen.dart';
import '../services/card_service.dart';
import '../services/account_service.dart';
import '../services/user_facing_error.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  final _supabase = Supabase.instance.client;
  final _cardService = CardService();
  final _stellar = StellarService();

  Map<String, dynamic>? _business;
  List<dynamic> _staffCards = [];
  List<Map<String, dynamic>> _transactions = [];
  bool _isLoading = true;
  double _walletBalance = 0.0;

  @override
  void initState() {
    super.initState();
    _fetchData();
  }

  Future<void> _confirmDeleteAccount() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete this account?'),
        content: const Text(
          'This removes your business, staff accounts and this device\u2019s data, '
          'and signs you out. Your login email stays registered \u2014 sign back in '
          'anytime to start fresh.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete', style: TextStyle(color: Colors.red)),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    try {
      final warning = await AccountService().deleteAccount();
      if (mounted) {
        if (warning != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(warning), backgroundColor: Colors.orange),
          );
        }
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const LandingScreen()),
          (route) => false,
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(userFacingError(e)), backgroundColor: Colors.red),
        );
      }
    }
  }

  Future<void> _fetchData() async {
    try {
      final businessRes = await _supabase.from('business')
          .select()
          .eq('owner_id', _supabase.auth.currentUser!.id)
          .maybeSingle();

      if (businessRes != null) {
        final staffRes = await _supabase.from('staff_member')
            .select('*, card_assignment(*)')
            .eq('business_id', businessRes['id'])
            .eq('status', 'active');

        final stellarPublicKey = businessRes['owner_stellar_public_key'];

        // Sync transactions for all active accounts in the background
        for (final staff in staffRes) {
          final cards = staff['card_assignment'] as List<dynamic>? ?? [];
          if (cards.isNotEmpty) {
            final card = cards.first;
            final stellarAccountId = card['stellar_account_id'];
            if (stellarAccountId != null) {
              _cardService.syncTransactions(
                cardAssignmentId: card['id'],
                stellarPublicKey: stellarAccountId,
              ).catchError((_) {});
            }
          }
        }

        // Fetch transactions
        List<Map<String, dynamic>> mappedTxs = [];
        try {
          final txRes = await _supabase.from('transaction_cache')
              .select('*, card_assignment!inner(staff_member!inner(name))')
              .order('occurred_at', ascending: false)
              .limit(20);

          mappedTxs = (txRes as List).map((tx) {
            final koboAmount = tx['amount_ngn'] as int? ?? 0;
            final isDebit = koboAmount < 0;
            final majorAmount = (koboAmount.abs() / 100).toStringAsFixed(2);
            final staffName = tx['card_assignment']['staff_member']['name'];

            return {
              'id': tx['id'],
              'staffName': staffName,
              'amount': majorAmount,
              'isDebit': isDebit,
              'description': tx['description'] ?? 'Stellar Payment',
              'occurred_at': tx['occurred_at'],
            };
          }).toList();
        } catch (e) {
          debugPrint('Transaction sync failed: $e');
        }

        // Fetch wallet balance
        double fetchedBalance = 0.0;
        if (stellarPublicKey != null) {
          try {
            fetchedBalance = await _stellar.getBalance(stellarPublicKey);
          } catch (e) {
            print('Error fetching balance: $e');
          }
        }

        if (mounted) {
          setState(() {
            _business = businessRes;
            _staffCards = staffRes;
            _transactions = mappedTxs;
            _walletBalance = fetchedBalance;
          });
        }
      }
    } catch (e) {
      print('Fetch error: $e');
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Widget _buildShimmerLoading() {
    return Scaffold(
      appBar: AppBar(title: const Text('Loading Wallet...')),
      body: Shimmer.fromColors(
        baseColor: Colors.grey[300]!,
        highlightColor: Colors.grey[100]!,
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(height: 20, width: 150, color: Colors.white),
              const SizedBox(height: 16),
              Container(height: 200, decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16))),
              const SizedBox(height: 32),
              Container(height: 20, width: 100, color: Colors.white),
              const SizedBox(height: 16),
              Container(height: 80, decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(8))),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_isLoading) {
      return _buildShimmerLoading();
    }

    if (_business == null) {
      return Scaffold(
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(32.0),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(Icons.storefront_rounded, size: 80, color: Colors.grey[400]),
                const SizedBox(height: 24),
                const Text(
                  "No Business Found",
                  style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 16),
                const Text(
                  "It looks like you haven't completed onboarding.",
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.grey),
                ),
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: () {
                    setState(() => _isLoading = true);
                    _fetchData();
                  },
                  child: const Text('Try Again'),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final stellarPublicKey = _business!['owner_stellar_public_key'];

    return Scaffold(
      appBar: AppBar(
        title: Text(_business!['name']),
        actions: [
          IconButton(
            icon: const Icon(Icons.account_balance_wallet_outlined),
            tooltip: 'Fund Wallet',
            onPressed: () {
              Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => const FundWalletScreen()),
              ).then((_) => _fetchData());
            },
          ),
          IconButton(
            icon: const Icon(Icons.refresh),
            tooltip: 'Refresh',
            onPressed: _fetchData,
          ),
          IconButton(
            icon: const Icon(Icons.logout),
            tooltip: 'Log Out',
            onPressed: () async {
              await Supabase.instance.client.auth.signOut();
              if (mounted) {
                Navigator.of(context).pushAndRemoveUntil(
                  MaterialPageRoute(builder: (_) => const LandingScreen()),
                  (route) => false,
                );
              }
            },
          ),
          PopupMenuButton<String>(
            tooltip: 'More',
            onSelected: (value) {
              if (value == 'delete') _confirmDeleteAccount();
            },
            itemBuilder: (context) => const [
              PopupMenuItem(value: 'delete', child: Text('Delete Account')),
            ],
          ),
        ],
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Main Wallet (Stellar)', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
            const SizedBox(height: 16),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Balance: ${_walletBalance.toStringAsFixed(2)} XLM', style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    Text('Account: ${stellarPublicKey ?? 'N/A'}', style: const TextStyle(fontSize: 12, color: Colors.grey)),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 32),
            const Text('Staff Accounts', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
            const SizedBox(height: 16),

            if (_staffCards.isEmpty)
              Container(
                padding: const EdgeInsets.all(24),
                decoration: BoxDecoration(
                  color: Colors.grey[100],
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Column(
                  children: [
                    Icon(Icons.group_off_rounded, size: 48, color: Colors.grey[400]),
                    const SizedBox(height: 16),
                    const Text('No staff members added yet.', style: TextStyle(fontWeight: FontWeight.bold)),
                  ],
                ),
              )
            else
              ..._staffCards.map((staff) {
                final cards = staff['card_assignment'] as List<dynamic>? ?? [];
                final hasAccount = cards.isNotEmpty;
                final account = hasAccount ? cards.first : null;

                return Card(
                  margin: const EdgeInsets.only(bottom: 12),
                  child: ListTile(
                    title: Text(staff['name']),
                    subtitle: Text(hasAccount ? 'Status: ${account['status'].toString().toUpperCase()}' : 'No account created'),
                    trailing: hasAccount
                      ? const Icon(Icons.settings)
                      : const Icon(Icons.add_card),
                    onTap: () {
                      if (hasAccount) {
                        Navigator.push(context, MaterialPageRoute(
                          builder: (_) => CardManagementScreen(
                            staffId: staff['id'],
                            cardAssignmentId: account['id'],
                            currentStatus: account['status'],
                          ),
                        )).then((_) => _fetchData());
                      } else {
                        Navigator.push(context, MaterialPageRoute(
                          builder: (_) => CardIssuanceScreen(
                            businessId: _business!['id'],
                            staffName: staff['name'],
                          ),
                        )).then((_) => _fetchData());
                      }
                    },
                  ),
                );
              }),

            const SizedBox(height: 16),
            ElevatedButton(
              onPressed: () {
                Navigator.push(context, MaterialPageRoute(
                  builder: (_) => CardIssuanceScreen(
                    businessId: _business!['id'],
                    staffName: '',
                  ),
                )).then((_) => _fetchData());
              },
              child: const Text('Add Staff Member'),
            ),

            const SizedBox(height: 32),
            const Text('Recent Staff Spending', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
            const SizedBox(height: 16),

            if (_transactions.isEmpty)
              const Text('No recent transactions', style: TextStyle(color: Colors.grey))
            else
              ..._transactions.map((tx) {
                final isDebit = tx['isDebit'] as bool;
                return ListTile(
                  leading: const CircleAvatar(child: Icon(Icons.payment)),
                  title: Text(tx['staffName'] ?? 'Spend'),
                  subtitle: Text(tx['description'] ?? ''),
                  trailing: Text(
                    '${isDebit ? '-' : '+'}\u20A6${tx['amount']}',
                    style: TextStyle(
                      color: isDebit ? Colors.red : Colors.green,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                );
              }),
          ],
        ),
      ),
    );
  }
}
