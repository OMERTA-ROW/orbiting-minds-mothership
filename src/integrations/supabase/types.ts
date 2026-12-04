export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      activation_activations: {
        Row: {
          activated_at: string | null
          actor_id: string | null
          attempt_id: string | null
          evidence: NonNullable<Json>
          kind: string
          reason: string
          started_at: string | null
          status: string
          step_revision: number | null
          step7_revision: number | null
          updated_at: string
          window_ends_at: string | null
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          actor_id?: string | null
          attempt_id?: string | null
          evidence?: NonNullable<Json>
          kind: string
          reason?: string
          started_at?: string | null
          status?: string
          step_revision?: number | null
          step7_revision?: number | null
          updated_at?: string
          window_ends_at?: string | null
        }
        Update: {
          activated_at?: string | null
          actor_id?: string | null
          attempt_id?: string | null
          evidence?: NonNullable<Json>
          kind?: string
          reason?: string
          started_at?: string | null
          status?: string
          step_revision?: number | null
          step7_revision?: number | null
          updated_at?: string
          window_ends_at?: string | null
        }
        Relationships: []
      }
      activation_approval_checks: {
        Row: {
          checked_at: string
          deployment_mode: string | null
          details: NonNullable<Json>
          evidence_version: number
          status: string
          step: number
          summary: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          deployment_mode?: string | null
          details?: NonNullable<Json>
          evidence_version: number
          status: string
          step: number
          summary: string
        }
        Update: {
          checked_at?: string
          deployment_mode?: string | null
          details?: NonNullable<Json>
          evidence_version?: number
          status?: string
          step?: number
          summary?: string
        }
        Relationships: []
      }
      activation_approvals: {
        Row: {
          approval_expires_at: string | null
          approver_id: string | null
          decided_at: string | null
          note: string
          revision: number
          spend_confirmations: Json | null
          status: string
          step: number
        }
        ComputedFields: never
        Insert: {
          approval_expires_at?: string | null
          approver_id?: string | null
          decided_at?: string | null
          note?: string
          revision?: number
          spend_confirmations?: Json | null
          status?: string
          step: number
        }
        Update: {
          approval_expires_at?: string | null
          approver_id?: string | null
          decided_at?: string | null
          note?: string
          revision?: number
          spend_confirmations?: Json | null
          status?: string
          step?: number
        }
        Relationships: []
      }
      ai_gateway_state: {
        Row: {
          blocked_at: string
          blocked_status: number
          feature: string
          message: string
        }
        ComputedFields: never
        Insert: {
          blocked_at?: string
          blocked_status: number
          feature: string
          message: string
        }
        Update: {
          blocked_at?: string
          blocked_status?: number
          feature?: string
          message?: string
        }
        Relationships: []
      }
      beta_access: {
        Row: {
          ai_approved: boolean
          approved_at: string | null
          paused: boolean
          studio_approved: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ai_approved?: boolean
          approved_at?: string | null
          paused?: boolean
          studio_approved?: boolean
          user_id: string
        }
        Update: {
          ai_approved?: boolean
          approved_at?: string | null
          paused?: boolean
          studio_approved?: boolean
          user_id?: string
        }
        Relationships: []
      }
      beta_agent_profiles: {
        Row: {
          created_at: string
          id: string
          model: string
          name: string
          operator_consent: boolean
          owner_id: string
          project_id: string
          provider: string
          scope: string
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          model: string
          name: string
          operator_consent: boolean
          owner_id?: string
          project_id: string
          provider: string
          scope?: string
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          model?: string
          name?: string
          operator_consent?: boolean
          owner_id?: string
          project_id?: string
          provider?: string
          scope?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "beta_agent_profiles_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      beta_audit: {
        Row: {
          action: string
          capability: string
          id: string
          occurred_at: string
          owner_id: string
          record_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          capability: string
          id?: string
          occurred_at?: string
          owner_id: string
          record_id: string
        }
        Update: {
          action?: string
          capability?: string
          id?: string
          occurred_at?: string
          owner_id?: string
          record_id?: string
        }
        Relationships: []
      }
      beta_projects: {
        Row: {
          brief: string
          created_at: string
          id: string
          name: string
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          brief?: string
          created_at?: string
          id?: string
          name: string
          owner_id?: string
        }
        Update: {
          brief?: string
          created_at?: string
          id?: string
          name?: string
          owner_id?: string
        }
        Relationships: []
      }
      claude_engine_settings: {
        Row: {
          agent_id: string
          enabled: boolean
          model: string
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          enabled?: boolean
          model: string
          owner_id: string
          updated_at?: string
        }
        Update: {
          agent_id?: string
          enabled?: boolean
          model?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      claude_prices: {
        Row: {
          confirmed_at: string
          confirmed_by: string
          in_cents_per_mtok: number
          model: string
          out_cents_per_mtok: number
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string
          confirmed_by: string
          in_cents_per_mtok: number
          model: string
          out_cents_per_mtok: number
        }
        Update: {
          confirmed_at?: string
          confirmed_by?: string
          in_cents_per_mtok?: number
          model?: string
          out_cents_per_mtok?: number
        }
        Relationships: []
      }
      claude_usage: {
        Row: {
          actual_cents: number | null
          agent_id: string
          estimate_cents: number
          id: string
          input_tokens: number | null
          model: string
          output_tokens: number | null
          owner_id: string
          reserved_at: string
          run_id: string
          settled_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          actual_cents?: number | null
          agent_id: string
          estimate_cents: number
          id?: string
          input_tokens?: number | null
          model: string
          output_tokens?: number | null
          owner_id: string
          reserved_at?: string
          run_id: string
          settled_at?: string | null
          status?: string
        }
        Update: {
          actual_cents?: number | null
          agent_id?: string
          estimate_cents?: number
          id?: string
          input_tokens?: number | null
          model?: string
          output_tokens?: number | null
          owner_id?: string
          reserved_at?: string
          run_id?: string
          settled_at?: string | null
          status?: string
        }
        Relationships: []
      }
      evolution_cloud_connections: {
        Row: {
          checked_at: string | null
          created_at: string
          detail: string | null
          id: string
          label: string
          owner_id: string
          provider: string
          status: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          label: string
          owner_id?: string
          provider: string
          status?: string
        }
        Update: {
          checked_at?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          label?: string
          owner_id?: string
          provider?: string
          status?: string
        }
        Relationships: []
      }
      evolution_directory: {
        Row: {
          cloud_connection_id: string | null
          created_at: string
          github_repo_id: number | null
          id: string
          lovable_project_id: string | null
          name: string
          notes: string
          owner_id: string
          updated_at: string
          website_checked_at: string | null
          website_status: number | null
          website_url: string | null
        }
        ComputedFields: never
        Insert: {
          cloud_connection_id?: string | null
          created_at?: string
          github_repo_id?: number | null
          id?: string
          lovable_project_id?: string | null
          name: string
          notes?: string
          owner_id?: string
          updated_at?: string
          website_checked_at?: string | null
          website_status?: number | null
          website_url?: string | null
        }
        Update: {
          cloud_connection_id?: string | null
          created_at?: string
          github_repo_id?: number | null
          id?: string
          lovable_project_id?: string | null
          name?: string
          notes?: string
          owner_id?: string
          updated_at?: string
          website_checked_at?: string | null
          website_status?: number | null
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "evolution_directory_cloud_connection_id_fkey"
            columns: ["cloud_connection_id"]
            isOneToOne: false
            referencedRelation: "evolution_cloud_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      evolution_github_repos: {
        Row: {
          archived: boolean
          default_branch: string | null
          first_seen_at: string
          full_name: string
          github_repo_id: number
          html_url: string
          id: string
          last_seen_at: string
          owner_id: string
          owner_login: string
          private: boolean
          pushed_at: string | null
          size_kb: number | null
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          default_branch?: string | null
          first_seen_at?: string
          full_name: string
          github_repo_id: number
          html_url: string
          id?: string
          last_seen_at?: string
          owner_id: string
          owner_login: string
          private: boolean
          pushed_at?: string | null
          size_kb?: number | null
        }
        Update: {
          archived?: boolean
          default_branch?: string | null
          first_seen_at?: string
          full_name?: string
          github_repo_id?: number
          html_url?: string
          id?: string
          last_seen_at?: string
          owner_id?: string
          owner_login?: string
          private?: boolean
          pushed_at?: string | null
          size_kb?: number | null
        }
        Relationships: []
      }
      evolution_github_sync_runs: {
        Row: {
          error: string | null
          finished_at: string | null
          id: string
          owner_id: string
          pages: number
          repos_seen: number
          sources: string[]
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          error?: string | null
          finished_at?: string | null
          id?: string
          owner_id: string
          pages?: number
          repos_seen?: number
          sources?: string[]
          started_at?: string
          status: string
        }
        Update: {
          error?: string | null
          finished_at?: string | null
          id?: string
          owner_id?: string
          pages?: number
          repos_seen?: number
          sources?: string[]
          started_at?: string
          status?: string
        }
        Relationships: []
      }
      evolution_project_configs: {
        Row: {
          branch: string
          build_command: string
          created_at: string
          id: string
          output_directory: string
          owner_id: string
          project_id: string
          revision: number
          source_url: string
        }
        ComputedFields: never
        Insert: {
          branch?: string
          build_command?: string
          created_at?: string
          id?: string
          output_directory?: string
          owner_id: string
          project_id: string
          revision: number
          source_url?: string
        }
        Update: {
          branch?: string
          build_command?: string
          created_at?: string
          id?: string
          output_directory?: string
          owner_id?: string
          project_id?: string
          revision?: number
          source_url?: string
        }
        Relationships: [
          {
            foreignKeyName: "evolution_project_configs_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      evolution_settings: {
        Row: {
          clone_all_opt_in: boolean
          github_orgs: string[]
          id: string
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          clone_all_opt_in?: boolean
          github_orgs?: string[]
          id?: string
          owner_id?: string
          updated_at?: string
        }
        Update: {
          clone_all_opt_in?: boolean
          github_orgs?: string[]
          id?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      evolution_site_versions: {
        Row: {
          created_at: string
          id: string
          note: string | null
          owner_id: string
          revision: number
          site_id: string
          snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          owner_id: string
          revision: number
          site_id: string
          snapshot: NonNullable<Json>
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          owner_id?: string
          revision?: number
          site_id?: string
          snapshot?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "evolution_site_versions_site_id_fkey"
            columns: ["site_id"]
            isOneToOne: false
            referencedRelation: "evolution_sites"
            referencedColumns: ["id"]
          },
        ]
      }
      evolution_sites: {
        Row: {
          created_at: string
          design: NonNullable<Json>
          id: string
          name: string
          owner_id: string
          pages: NonNullable<Json>
          revision: number
          settings: NonNullable<Json>
          template: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          design?: NonNullable<Json>
          id?: string
          name: string
          owner_id: string
          pages?: NonNullable<Json>
          revision?: number
          settings?: NonNullable<Json>
          template: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          design?: NonNullable<Json>
          id?: string
          name?: string
          owner_id?: string
          pages?: NonNullable<Json>
          revision?: number
          settings?: NonNullable<Json>
          template?: string
          updated_at?: string
        }
        Relationships: []
      }
      evolution_treasury_accounts: {
        Row: {
          created_at: string
          daily_limit_units: number
          id: string
          name: string
          owner_id: string
          per_transfer_limit_units: number
          request_id: string
          status: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          daily_limit_units: number
          id?: string
          name: string
          owner_id: string
          per_transfer_limit_units: number
          request_id: string
          status?: string
          verified_at?: string | null
        }
        Update: {
          created_at?: string
          daily_limit_units?: number
          id?: string
          name?: string
          owner_id?: string
          per_transfer_limit_units?: number
          request_id?: string
          status?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      evolution_treasury_audit: {
        Row: {
          account_id: string | null
          action: string
          created_at: string
          detail: NonNullable<Json>
          id: number
          journal_id: string | null
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          action: string
          created_at?: string
          detail?: NonNullable<Json>
          id?: never
          journal_id?: string | null
          owner_id: string
        }
        Update: {
          account_id?: string | null
          action?: string
          created_at?: string
          detail?: NonNullable<Json>
          id?: never
          journal_id?: string | null
          owner_id?: string
        }
        Relationships: []
      }
      evolution_treasury_entries: {
        Row: {
          account_id: string | null
          created_at: string
          entry_role: string
          id: number
          journal_id: string
          owner_id: string
          signed_units: number
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          created_at?: string
          entry_role: string
          id?: never
          journal_id: string
          owner_id: string
          signed_units: number
        }
        Update: {
          account_id?: string | null
          created_at?: string
          entry_role?: string
          id?: never
          journal_id?: string
          owner_id?: string
          signed_units?: number
        }
        Relationships: [
          {
            foreignKeyName: "evolution_treasury_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "evolution_treasury_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evolution_treasury_entries_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "evolution_treasury_journals"
            referencedColumns: ["id"]
          },
        ]
      }
      evolution_treasury_journals: {
        Row: {
          amount_units: number
          created_at: string
          destination_account_id: string | null
          expires_at: string
          id: string
          kind: string
          note: string
          owner_id: string
          posted_at: string | null
          request_id: string
          source_account_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          amount_units: number
          created_at?: string
          destination_account_id?: string | null
          expires_at?: string
          id?: string
          kind: string
          note?: string
          owner_id: string
          posted_at?: string | null
          request_id: string
          source_account_id?: string | null
          status?: string
        }
        Update: {
          amount_units?: number
          created_at?: string
          destination_account_id?: string | null
          expires_at?: string
          id?: string
          kind?: string
          note?: string
          owner_id?: string
          posted_at?: string | null
          request_id?: string
          source_account_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "evolution_treasury_journals_destination_account_id_fkey"
            columns: ["destination_account_id"]
            isOneToOne: false
            referencedRelation: "evolution_treasury_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evolution_treasury_journals_source_account_id_fkey"
            columns: ["source_account_id"]
            isOneToOne: false
            referencedRelation: "evolution_treasury_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      forge_creator_versions: {
        Row: {
          asset_id: string | null
          canon_id: string | null
          content: NonNullable<Json>
          created_at: string
          id: string
          kind: string
          owner_id: string
          prepared_at: string | null
          project_id: string
          reviewed_at: string | null
          revision: number
          sha256: string
          state: string
        }
        ComputedFields: never
        Insert: {
          asset_id?: string | null
          canon_id?: string | null
          content: NonNullable<Json>
          created_at?: string
          id?: string
          kind: string
          owner_id: string
          prepared_at?: string | null
          project_id: string
          reviewed_at?: string | null
          revision?: number
          sha256: string
          state?: string
        }
        Update: {
          asset_id?: string | null
          canon_id?: string | null
          content?: NonNullable<Json>
          created_at?: string
          id?: string
          kind?: string
          owner_id?: string
          prepared_at?: string | null
          project_id?: string
          reviewed_at?: string | null
          revision?: number
          sha256?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "forge_creator_versions_asset_id_owner_id_fkey"
            columns: ["asset_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "studio_assets"
            referencedColumns: ["id", "owner_id"]
          },
          {
            foreignKeyName: "forge_creator_versions_canon_id_owner_id_fkey"
            columns: ["canon_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "forge_creator_versions"
            referencedColumns: ["id", "owner_id"]
          },
          {
            foreignKeyName: "forge_creator_versions_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      forge_reviews: {
        Row: {
          created_at: string
          export_approved: boolean
          id: string
          owner_id: string
          privacy_consent: boolean
          rights_consent: boolean
          sha256: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          export_approved: boolean
          id?: string
          owner_id?: string
          privacy_consent: boolean
          rights_consent: boolean
          sha256: string
          version_id: string
        }
        Update: {
          created_at?: string
          export_approved?: boolean
          id?: string
          owner_id?: string
          privacy_consent?: boolean
          rights_consent?: boolean
          sha256?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "forge_reviews_version_id_owner_id_sha256_fkey"
            columns: ["version_id", "owner_id", "sha256"]
            isOneToOne: false
            referencedRelation: "forge_versions"
            referencedColumns: ["id", "owner_id", "sha256"]
          },
        ]
      }
      forge_versions: {
        Row: {
          actual_cost: number | null
          content: NonNullable<Json>
          cost_status: string
          created_at: string
          evidence: NonNullable<Json>
          id: string
          kind: string
          output_id: string | null
          owner_id: string
          processor: string
          project_id: string
          revision: number
          sha256: string
          source_id: string | null
        }
        ComputedFields: never
        Insert: {
          actual_cost?: number | null
          content: NonNullable<Json>
          cost_status?: string
          created_at?: string
          evidence: NonNullable<Json>
          id?: string
          kind: string
          output_id?: string | null
          owner_id: string
          processor: string
          project_id: string
          revision: number
          sha256: string
          source_id?: string | null
        }
        Update: {
          actual_cost?: number | null
          content?: NonNullable<Json>
          cost_status?: string
          created_at?: string
          evidence?: NonNullable<Json>
          id?: string
          kind?: string
          output_id?: string | null
          owner_id?: string
          processor?: string
          project_id?: string
          revision?: number
          sha256?: string
          source_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "forge_versions_output_id_owner_id_fkey"
            columns: ["output_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "studio_assets"
            referencedColumns: ["id", "owner_id"]
          },
          {
            foreignKeyName: "forge_versions_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
          {
            foreignKeyName: "forge_versions_source_id_owner_id_fkey"
            columns: ["source_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "studio_assets"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          created_by: string
          declined_at: string | null
          email: string
          expires_at: string
          id: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["app_role"]
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          created_by: string
          declined_at?: string | null
          email: string
          expires_at: string
          id?: string
          revoked_at?: string | null
          role: Database["public"]["Enums"]["app_role"]
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          created_by?: string
          declined_at?: string | null
          email?: string
          expires_at?: string
          id?: string
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          token_hash?: string
        }
        Relationships: []
      }
      jackboy_dispatch_grants: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          jackboy_owner_id: string
          job_id: string
          kind: string
          owner_id: string
          payload_digest: string
          project_id: string
          repo: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id: string
          jackboy_owner_id: string
          job_id: string
          kind: string
          owner_id: string
          payload_digest: string
          project_id: string
          repo: string
          revoked_at?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          jackboy_owner_id?: string
          job_id?: string
          kind?: string
          owner_id?: string
          payload_digest?: string
          project_id?: string
          repo?: string
          revoked_at?: string | null
        }
        Relationships: []
      }
      jackboy_dispatch_jobs: {
        Row: {
          created_at: string
          grant_id: string
          id: string
          payload_digest: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          grant_id: string
          id: string
          payload_digest: string
          status: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          grant_id?: string
          id?: string
          payload_digest?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "jackboy_dispatch_jobs_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "jackboy_dispatch_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      jackboy_dispatch_nonces: {
        Row: {
          created_at: string
          nonce: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          nonce: string
        }
        Update: {
          created_at?: string
          nonce?: string
        }
        Relationships: []
      }
      jackboy_permits: {
        Row: {
          closed_at: string | null
          closed_reason: string | null
          daily_usd: number
          digest: string
          expires_at: string
          issued_at: string
          job_id: string
          kind: string
          per_call_usd: number
          per_task_usd: number
          permit_id: string
          renewals: number
          signature_digest: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_reason?: string | null
          daily_usd: number
          digest: string
          expires_at: string
          issued_at?: string
          job_id: string
          kind: string
          per_call_usd: number
          per_task_usd: number
          permit_id: string
          renewals?: number
          signature_digest: string
          status?: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_reason?: string | null
          daily_usd?: number
          digest?: string
          expires_at?: string
          issued_at?: string
          job_id?: string
          kind?: string
          per_call_usd?: number
          per_task_usd?: number
          permit_id?: string
          renewals?: number
          signature_digest?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      jackboy_safety_nonces: {
        Row: {
          nonce: string
          seen_at: string
        }
        ComputedFields: never
        Insert: {
          nonce: string
          seen_at?: string
        }
        Update: {
          nonce?: string
          seen_at?: string
        }
        Relationships: []
      }
      jackboy_safety_state: {
        Row: {
          active_permits: number | null
          authorization_expires_at: string | null
          autonomous_allowed: boolean | null
          blocked_by: string | null
          cancellation: string | null
          code_enabled: boolean | null
          code_stop: boolean | null
          expires_at: string | null
          id: number
          manual_allowed: boolean | null
          observed_at: string | null
          paused: boolean | null
          proof_digest: string | null
          reason: string
          recorded_at: string
          source: string
          state: string
        }
        ComputedFields: never
        Insert: {
          active_permits?: number | null
          authorization_expires_at?: string | null
          autonomous_allowed?: boolean | null
          blocked_by?: string | null
          cancellation?: string | null
          code_enabled?: boolean | null
          code_stop?: boolean | null
          expires_at?: string | null
          id: number
          manual_allowed?: boolean | null
          observed_at?: string | null
          paused?: boolean | null
          proof_digest?: string | null
          reason?: string
          recorded_at?: string
          source?: string
          state?: string
        }
        Update: {
          active_permits?: number | null
          authorization_expires_at?: string | null
          autonomous_allowed?: boolean | null
          blocked_by?: string | null
          cancellation?: string | null
          code_enabled?: boolean | null
          code_stop?: boolean | null
          expires_at?: string | null
          id?: number
          manual_allowed?: boolean | null
          observed_at?: string | null
          paused?: boolean | null
          proof_digest?: string | null
          reason?: string
          recorded_at?: string
          source?: string
          state?: string
        }
        Relationships: []
      }
      knowledge_briefs: {
        Row: {
          brief_date: string
          created_at: string
          entries: NonNullable<Json>
          id: string
          item_count: number
          model: string
          overview: string
          run_id: string | null
        }
        ComputedFields: never
        Insert: {
          brief_date: string
          created_at?: string
          entries?: NonNullable<Json>
          id?: string
          item_count?: number
          model: string
          overview: string
          run_id?: string | null
        }
        Update: {
          brief_date?: string
          created_at?: string
          entries?: NonNullable<Json>
          id?: string
          item_count?: number
          model?: string
          overview?: string
          run_id?: string | null
        }
        Relationships: []
      }
      knowledge_items: {
        Row: {
          categories: string[]
          collected_at: string
          id: string
          published_at: string | null
          run_id: string | null
          source_id: string
          source_name: string
          summary: string
          title: string
          url: string
        }
        ComputedFields: never
        Insert: {
          categories?: string[]
          collected_at?: string
          id?: string
          published_at?: string | null
          run_id?: string | null
          source_id: string
          source_name: string
          summary?: string
          title: string
          url: string
        }
        Update: {
          categories?: string[]
          collected_at?: string
          id?: string
          published_at?: string | null
          run_id?: string | null
          source_id?: string
          source_name?: string
          summary?: string
          title?: string
          url?: string
        }
        Relationships: []
      }
      knowledge_job_state: {
        Row: {
          brief_attempt_date: string | null
          brief_attempt_pending: boolean
          brief_attempt_run: string | null
          id: number
          lease_owner: string | null
          lease_until: string | null
          paused_at: string | null
          paused_reason: string | null
          paused_status: number | null
        }
        ComputedFields: never
        Insert: {
          brief_attempt_date?: string | null
          brief_attempt_pending?: boolean
          brief_attempt_run?: string | null
          id?: number
          lease_owner?: string | null
          lease_until?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          paused_status?: number | null
        }
        Update: {
          brief_attempt_date?: string | null
          brief_attempt_pending?: boolean
          brief_attempt_run?: string | null
          id?: number
          lease_owner?: string | null
          lease_until?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          paused_status?: number | null
        }
        Relationships: []
      }
      knowledge_runs: {
        Row: {
          brief_message: string | null
          brief_status: string
          duplicates: number
          fetched: number
          finished_at: string | null
          id: string
          inserted: number
          source_errors: NonNullable<Json>
          started_at: string
          status: string
          trigger: string
        }
        ComputedFields: never
        Insert: {
          brief_message?: string | null
          brief_status?: string
          duplicates?: number
          fetched?: number
          finished_at?: string | null
          id?: string
          inserted?: number
          source_errors?: NonNullable<Json>
          started_at?: string
          status?: string
          trigger?: string
        }
        Update: {
          brief_message?: string | null
          brief_status?: string
          duplicates?: number
          fetched?: number
          finished_at?: string | null
          id?: string
          inserted?: number
          source_errors?: NonNullable<Json>
          started_at?: string
          status?: string
          trigger?: string
        }
        Relationships: []
      }
      neuro_components: {
        Row: {
          active_revision: number
          autonomy_enabled: boolean
          created_at: string
          id: string
          integration_status: string
          name: string
          owner_id: string
          pathway_key: string
        }
        ComputedFields: never
        Insert: {
          active_revision?: number
          autonomy_enabled?: boolean
          created_at?: string
          id?: string
          integration_status?: string
          name: string
          owner_id: string
          pathway_key: string
        }
        Update: {
          active_revision?: number
          autonomy_enabled?: boolean
          created_at?: string
          id?: string
          integration_status?: string
          name?: string
          owner_id?: string
          pathway_key?: string
        }
        Relationships: []
      }
      neuro_reviews: {
        Row: {
          action: string
          component_id: string
          created_at: string
          id: string
          note: string
          owner_id: string
          previous_revision: number
          revision: number
        }
        ComputedFields: never
        Insert: {
          action: string
          component_id: string
          created_at?: string
          id?: string
          note: string
          owner_id: string
          previous_revision: number
          revision: number
        }
        Update: {
          action?: string
          component_id?: string
          created_at?: string
          id?: string
          note?: string
          owner_id?: string
          previous_revision?: number
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "neuro_reviews_owner_id_component_id_fkey"
            columns: ["owner_id", "component_id"]
            isOneToOne: false
            referencedRelation: "neuro_components"
            referencedColumns: ["owner_id", "id"]
          },
        ]
      }
      neuro_revisions: {
        Row: {
          base_revision: number
          component_id: string
          created_at: string
          digest: string
          id: string
          owner_id: string
          profile: NonNullable<Json>
          revision: number
        }
        ComputedFields: never
        Insert: {
          base_revision: number
          component_id: string
          created_at?: string
          digest: string
          id?: string
          owner_id: string
          profile: NonNullable<Json>
          revision: number
        }
        Update: {
          base_revision?: number
          component_id?: string
          created_at?: string
          digest?: string
          id?: string
          owner_id?: string
          profile?: NonNullable<Json>
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "neuro_revisions_owner_id_component_id_fkey"
            columns: ["owner_id", "component_id"]
            isOneToOne: false
            referencedRelation: "neuro_components"
            referencedColumns: ["owner_id", "id"]
          },
        ]
      }
      omni_agent_jobs: {
        Row: {
          agent_id: string
          cost_cents: number
          created_at: string
          cursor: string | null
          ended_at: string | null
          id: string
          input: string
          kind: string
          origin: string
          session_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          cost_cents?: number
          created_at?: string
          cursor?: string | null
          ended_at?: string | null
          id?: string
          input: string
          kind: string
          origin: string
          session_id: string
          status?: string
        }
        Update: {
          agent_id?: string
          cost_cents?: number
          created_at?: string
          cursor?: string | null
          ended_at?: string | null
          id?: string
          input?: string
          kind?: string
          origin?: string
          session_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_agent_jobs_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "omni_agent_jobs_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "omni_workspace_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_agent_memories: {
        Row: {
          agent_id: string
          body: string
          body_sha256: string
          created_at: string
          id: string
          kind: string
          owner_id: string
          source_kind: string
          source_ref: string
          title: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          body: string
          body_sha256: string
          created_at?: string
          id?: string
          kind: string
          owner_id: string
          source_kind: string
          source_ref?: string
          title: string
        }
        Update: {
          agent_id?: string
          body?: string
          body_sha256?: string
          created_at?: string
          id?: string
          kind?: string
          owner_id?: string
          source_kind?: string
          source_ref?: string
          title?: string
        }
        Relationships: []
      }
      omni_agent_memory_audit: {
        Row: {
          actor_id: string
          agent_id: string
          at: string
          event: string
          id: number
          item_count: number
          memory_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          agent_id: string
          at?: string
          event: string
          id?: never
          item_count?: number
          memory_id?: string | null
        }
        Update: {
          actor_id?: string
          agent_id?: string
          at?: string
          event?: string
          id?: never
          item_count?: number
          memory_id?: string | null
        }
        Relationships: []
      }
      omni_agent_memory_settings: {
        Row: {
          agent_id: string
          owner_id: string
          save_chats: boolean
          updated_at: string
          use_in_chat: boolean
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          owner_id: string
          save_chats?: boolean
          updated_at?: string
          use_in_chat?: boolean
        }
        Update: {
          agent_id?: string
          owner_id?: string
          save_chats?: boolean
          updated_at?: string
          use_in_chat?: boolean
        }
        Relationships: []
      }
      omni_agent_runs: {
        Row: {
          consent: boolean
          created_at: string
          error_message: string | null
          error_status: number | null
          finished_at: string | null
          gateway_run_id: string | null
          id: string
          input_tokens: number | null
          message: string
          model: string
          output_tokens: number | null
          owner_id: string
          project_id: string
          result: string
          status: string
          total_tokens: number | null
        }
        ComputedFields: never
        Insert: {
          consent: boolean
          created_at?: string
          error_message?: string | null
          error_status?: number | null
          finished_at?: string | null
          gateway_run_id?: string | null
          id: string
          input_tokens?: number | null
          message: string
          model: string
          output_tokens?: number | null
          owner_id: string
          project_id: string
          result?: string
          status?: string
          total_tokens?: number | null
        }
        Update: {
          consent?: boolean
          created_at?: string
          error_message?: string | null
          error_status?: number | null
          finished_at?: string | null
          gateway_run_id?: string | null
          id?: string
          input_tokens?: number | null
          message?: string
          model?: string
          output_tokens?: number | null
          owner_id?: string
          project_id?: string
          result?: string
          status?: string
          total_tokens?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "omni_agent_runs_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      omni_agent_steps: {
        Row: {
          agent_id: string
          body: string
          body_sha256: string | null
          cost_cents: number
          created_at: string
          decided_at: string | null
          exit_code: number | null
          id: string
          job_id: string
          kind: string
          model: string | null
          remote_id: string
          session_id: string
          status: string
          stream: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          body?: string
          body_sha256?: string | null
          cost_cents?: number
          created_at?: string
          decided_at?: string | null
          exit_code?: number | null
          id?: string
          job_id: string
          kind: string
          model?: string | null
          remote_id: string
          session_id: string
          status: string
          stream?: string | null
          title?: string
        }
        Update: {
          agent_id?: string
          body?: string
          body_sha256?: string | null
          cost_cents?: number
          created_at?: string
          decided_at?: string | null
          exit_code?: number | null
          id?: string
          job_id?: string
          kind?: string
          model?: string | null
          remote_id?: string
          session_id?: string
          status?: string
          stream?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_agent_steps_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "omni_agent_steps_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "omni_agent_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_agents: {
        Row: {
          allowed_actions: string[]
          budget_day_cents: number
          budget_task_cents: number
          budget_total_cents: number
          display_name: string
          id: string
          link_kind: string
          model: string | null
          status: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          allowed_actions?: string[]
          budget_day_cents?: number
          budget_task_cents?: number
          budget_total_cents?: number
          display_name: string
          id: string
          link_kind: string
          model?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          allowed_actions?: string[]
          budget_day_cents?: number
          budget_task_cents?: number
          budget_total_cents?: number
          display_name?: string
          id?: string
          link_kind?: string
          model?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      omni_api_keys: {
        Row: {
          created_at: string
          created_by: string | null
          expires_at: string | null
          id: string
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          never_expires: boolean
          rotated_at: string | null
          scopes: string[]
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          never_expires?: boolean
          rotated_at?: string | null
          scopes?: string[]
          status?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          never_expires?: boolean
          rotated_at?: string | null
          scopes?: string[]
          status?: string
        }
        Relationships: []
      }
      omni_autonomy_windows: {
        Row: {
          agent_id: string
          end_reason: string | null
          ended_at: string | null
          expires_at: string
          id: string
          owner_id: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          end_reason?: string | null
          ended_at?: string | null
          expires_at: string
          id?: string
          owner_id: string
          started_at?: string
        }
        Update: {
          agent_id?: string
          end_reason?: string | null
          ended_at?: string | null
          expires_at?: string
          id?: string
          owner_id?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_autonomy_windows_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_code_job_events: {
        Row: {
          actor: string
          agent_id: string
          at: string
          detail: NonNullable<Json>
          event: string
          id: number
          job_id: string
        }
        ComputedFields: never
        Insert: {
          actor: string
          agent_id: string
          at?: string
          detail?: NonNullable<Json>
          event: string
          id?: never
          job_id: string
        }
        Update: {
          actor?: string
          agent_id?: string
          at?: string
          detail?: NonNullable<Json>
          event?: string
          id?: never
          job_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_code_job_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "omni_code_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_code_jobs: {
        Row: {
          agent_id: string
          approved_at: string | null
          approved_by: string | null
          attempts: number
          checkpoint: string | null
          cost_cents: number
          created_at: string
          destructive: boolean
          ended_at: string | null
          error: string | null
          id: string
          instructions: string
          kind: string
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          not_before: string | null
          owner_id: string
          plan_id: string | null
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          approved_at?: string | null
          approved_by?: string | null
          attempts?: number
          checkpoint?: string | null
          cost_cents?: number
          created_at?: string
          destructive?: boolean
          ended_at?: string | null
          error?: string | null
          id?: string
          instructions?: string
          kind: string
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          not_before?: string | null
          owner_id: string
          plan_id?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          agent_id?: string
          approved_at?: string | null
          approved_by?: string | null
          attempts?: number
          checkpoint?: string | null
          cost_cents?: number
          created_at?: string
          destructive?: boolean
          ended_at?: string | null
          error?: string | null
          id?: string
          instructions?: string
          kind?: string
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          not_before?: string | null
          owner_id?: string
          plan_id?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_code_jobs_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_code_service: {
        Row: {
          always_on: boolean
          always_on_until: string | null
          changed_at: string
          changed_by: string | null
          id: number
          idle_only: boolean
          jobs_per_agent_hour: number
          max_concurrent: number
          max_per_agent: number
          min_idle_minutes: number
          window_end_hour: number | null
          window_start_hour: number | null
        }
        ComputedFields: never
        Insert: {
          always_on?: boolean
          always_on_until?: string | null
          changed_at?: string
          changed_by?: string | null
          id: number
          idle_only?: boolean
          jobs_per_agent_hour?: number
          max_concurrent?: number
          max_per_agent?: number
          min_idle_minutes?: number
          window_end_hour?: number | null
          window_start_hour?: number | null
        }
        Update: {
          always_on?: boolean
          always_on_until?: string | null
          changed_at?: string
          changed_by?: string | null
          id?: number
          idle_only?: boolean
          jobs_per_agent_hour?: number
          max_concurrent?: number
          max_per_agent?: number
          min_idle_minutes?: number
          window_end_hour?: number | null
          window_start_hour?: number | null
        }
        Relationships: []
      }
      omni_delegated_chat_runs: {
        Row: {
          delegation_id: string
          error_reason: string | null
          error_status: number | null
          finished_at: string | null
          gateway_run_id: string | null
          id: string
          input_chars: number
          input_tokens: number | null
          memory_agent_id: string | null
          memory_chars: number | null
          memory_entries: number | null
          message_count: number
          model: string
          output_tokens: number | null
          owner_id: string
          reply_chars: number | null
          saved_memory_id: string | null
          started_at: string
          status: string
          total_tokens: number | null
        }
        ComputedFields: never
        Insert: {
          delegation_id: string
          error_reason?: string | null
          error_status?: number | null
          finished_at?: string | null
          gateway_run_id?: string | null
          id?: string
          input_chars: number
          input_tokens?: number | null
          memory_agent_id?: string | null
          memory_chars?: number | null
          memory_entries?: number | null
          message_count: number
          model: string
          output_tokens?: number | null
          owner_id: string
          reply_chars?: number | null
          saved_memory_id?: string | null
          started_at?: string
          status?: string
          total_tokens?: number | null
        }
        Update: {
          delegation_id?: string
          error_reason?: string | null
          error_status?: number | null
          finished_at?: string | null
          gateway_run_id?: string | null
          id?: string
          input_chars?: number
          input_tokens?: number | null
          memory_agent_id?: string | null
          memory_chars?: number | null
          memory_entries?: number | null
          message_count?: number
          model?: string
          output_tokens?: number | null
          owner_id?: string
          reply_chars?: number | null
          saved_memory_id?: string | null
          started_at?: string
          status?: string
          total_tokens?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "omni_delegated_chat_runs_delegation_id_fkey"
            columns: ["delegation_id"]
            isOneToOne: false
            referencedRelation: "omni_delegations"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_delegation_codes: {
        Row: {
          audience: string
          client_id: string
          code_challenge: string
          code_hash: string
          created_at: string
          delegation_id: string | null
          expires_at: string
          id: string
          owner_id: string
          redirect_uri: string
          scopes: string[]
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          audience: string
          client_id: string
          code_challenge: string
          code_hash: string
          created_at?: string
          delegation_id?: string | null
          expires_at: string
          id?: string
          owner_id: string
          redirect_uri: string
          scopes: string[]
          used_at?: string | null
        }
        Update: {
          audience?: string
          client_id?: string
          code_challenge?: string
          code_hash?: string
          created_at?: string
          delegation_id?: string | null
          expires_at?: string
          id?: string
          owner_id?: string
          redirect_uri?: string
          scopes?: string[]
          used_at?: string | null
        }
        Relationships: []
      }
      omni_delegations: {
        Row: {
          audience: string
          client_id: string
          code_id: string
          expires_at: string
          id: string
          issued_at: string
          last_used_at: string | null
          owner_id: string
          revoked_at: string | null
          revoked_reason: string | null
          scopes: string[]
          token_hash: string
          token_prefix: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          client_id: string
          code_id: string
          expires_at: string
          id?: string
          issued_at?: string
          last_used_at?: string | null
          owner_id: string
          revoked_at?: string | null
          revoked_reason?: string | null
          scopes: string[]
          token_hash: string
          token_prefix: string
        }
        Update: {
          audience?: string
          client_id?: string
          code_id?: string
          expires_at?: string
          id?: string
          issued_at?: string
          last_used_at?: string | null
          owner_id?: string
          revoked_at?: string | null
          revoked_reason?: string | null
          scopes?: string[]
          token_hash?: string
          token_prefix?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_delegations_code_id_fkey"
            columns: ["code_id"]
            isOneToOne: true
            referencedRelation: "omni_delegation_codes"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_dock_devices: {
        Row: {
          app_version: string
          approved_at: string | null
          approved_by: string | null
          branch_kind: string
          claimed_at: string
          id: string
          invite_id: string
          key_fingerprint: string
          label: string
          last_seen_at: string | null
          permissions: string[]
          platform: string
          public_key: NonNullable<Json>
          reported_capabilities: string[]
          requested_permissions: string[]
          revision: number
          revoke_reason: string
          revoked_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string
          approved_at?: string | null
          approved_by?: string | null
          branch_kind: string
          claimed_at?: string
          id?: string
          invite_id: string
          key_fingerprint: string
          label: string
          last_seen_at?: string | null
          permissions?: string[]
          platform: string
          public_key: NonNullable<Json>
          reported_capabilities?: string[]
          requested_permissions?: string[]
          revision?: number
          revoke_reason?: string
          revoked_at?: string | null
          status?: string
        }
        Update: {
          app_version?: string
          approved_at?: string | null
          approved_by?: string | null
          branch_kind?: string
          claimed_at?: string
          id?: string
          invite_id?: string
          key_fingerprint?: string
          label?: string
          last_seen_at?: string | null
          permissions?: string[]
          platform?: string
          public_key?: NonNullable<Json>
          reported_capabilities?: string[]
          requested_permissions?: string[]
          revision?: number
          revoke_reason?: string
          revoked_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_dock_devices_invite_id_fkey"
            columns: ["invite_id"]
            isOneToOne: false
            referencedRelation: "omni_dock_invites"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_dock_events: {
        Row: {
          created_at: string
          detail: string
          device_id: string | null
          event: string
          id: string
          invite_id: string | null
          outcome: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string
          device_id?: string | null
          event: string
          id?: string
          invite_id?: string | null
          outcome: string
        }
        Update: {
          created_at?: string
          detail?: string
          device_id?: string | null
          event?: string
          id?: string
          invite_id?: string | null
          outcome?: string
        }
        Relationships: []
      }
      omni_dock_invites: {
        Row: {
          branch_kind: string
          cancelled_at: string | null
          code_hash: string
          consumed_at: string | null
          consumed_device: string | null
          created_at: string
          created_by: string
          expires_at: string
          id: string
          requested_permissions: string[]
        }
        ComputedFields: never
        Insert: {
          branch_kind: string
          cancelled_at?: string | null
          code_hash: string
          consumed_at?: string | null
          consumed_device?: string | null
          created_at?: string
          created_by: string
          expires_at: string
          id?: string
          requested_permissions?: string[]
        }
        Update: {
          branch_kind?: string
          cancelled_at?: string | null
          code_hash?: string
          consumed_at?: string | null
          consumed_device?: string | null
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          requested_permissions?: string[]
        }
        Relationships: []
      }
      omni_dock_nonces: {
        Row: {
          device_id: string
          nonce: string
          seen_at: string
        }
        ComputedFields: never
        Insert: {
          device_id: string
          nonce: string
          seen_at?: string
        }
        Update: {
          device_id?: string
          nonce?: string
          seen_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_dock_nonces_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "omni_dock_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_file_journal: {
        Row: {
          at: string
          id: number
          op: NonNullable<Json>
          op_index: number
          plan_id: string
          result: string
          trashed_to: string | null
          undo: boolean
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: never
          op: NonNullable<Json>
          op_index: number
          plan_id: string
          result: string
          trashed_to?: string | null
          undo?: boolean
        }
        Update: {
          at?: string
          id?: never
          op?: NonNullable<Json>
          op_index?: number
          plan_id?: string
          result?: string
          trashed_to?: string | null
          undo?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "omni_file_journal_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "omni_file_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_file_plans: {
        Row: {
          applied_at: string | null
          approved_at: string | null
          approved_by: string | null
          confirmed_destructive: number[]
          created_at: string
          grant_id: string
          id: string
          ops: NonNullable<Json>
          owner_id: string
          plan_sha256: string
          status: string
          summary: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          approved_at?: string | null
          approved_by?: string | null
          confirmed_destructive?: number[]
          created_at?: string
          grant_id: string
          id?: string
          ops?: NonNullable<Json>
          owner_id: string
          plan_sha256: string
          status?: string
          summary?: NonNullable<Json>
        }
        Update: {
          applied_at?: string | null
          approved_at?: string | null
          approved_by?: string | null
          confirmed_destructive?: number[]
          created_at?: string
          grant_id?: string
          id?: string
          ops?: NonNullable<Json>
          owner_id?: string
          plan_sha256?: string
          status?: string
          summary?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "omni_file_plans_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "omni_mac_folder_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_fusion_sessions: {
        Row: {
          created_at: string
          finished_at: string | null
          first_agent: string
          id: string
          max_replies: number
          owner_id: string
          status: string
          topic: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          finished_at?: string | null
          first_agent: string
          id?: string
          max_replies: number
          owner_id: string
          status?: string
          topic: string
        }
        Update: {
          created_at?: string
          finished_at?: string | null
          first_agent?: string
          id?: string
          max_replies?: number
          owner_id?: string
          status?: string
          topic?: string
        }
        Relationships: []
      }
      omni_fusion_turns: {
        Row: {
          agent_id: string
          error_reason: string | null
          error_status: number | null
          finished_at: string | null
          gateway_run_id: string | null
          id: string
          input_tokens: number | null
          output_tokens: number | null
          owner_id: string
          reply: string | null
          session_id: string
          started_at: string
          status: string
          total_tokens: number | null
          turn_no: number
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          error_reason?: string | null
          error_status?: number | null
          finished_at?: string | null
          gateway_run_id?: string | null
          id?: string
          input_tokens?: number | null
          output_tokens?: number | null
          owner_id: string
          reply?: string | null
          session_id: string
          started_at?: string
          status?: string
          total_tokens?: number | null
          turn_no: number
        }
        Update: {
          agent_id?: string
          error_reason?: string | null
          error_status?: number | null
          finished_at?: string | null
          gateway_run_id?: string | null
          id?: string
          input_tokens?: number | null
          output_tokens?: number | null
          owner_id?: string
          reply?: string | null
          session_id?: string
          started_at?: string
          status?: string
          total_tokens?: number | null
          turn_no?: number
        }
        Relationships: [
          {
            foreignKeyName: "omni_fusion_turns_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "omni_fusion_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_mac_folder_grants: {
        Row: {
          created_at: string
          device_id: string | null
          expires_at: string
          id: string
          mode: string
          owner_id: string
          path: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id?: string | null
          expires_at: string
          id?: string
          mode: string
          owner_id: string
          path: string
          revoked_at?: string | null
        }
        Update: {
          created_at?: string
          device_id?: string | null
          expires_at?: string
          id?: string
          mode?: string
          owner_id?: string
          path?: string
          revoked_at?: string | null
        }
        Relationships: []
      }
      omni_noop_jobs: {
        Row: {
          created_at: string
          duration_ms: number
          ended_at: string | null
          id: string
          lease_expires_at: string | null
          owner_id: string
          reason: string | null
          started_at: string | null
          status: string
          worker_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          duration_ms: number
          ended_at?: string | null
          id?: string
          lease_expires_at?: string | null
          owner_id: string
          reason?: string | null
          started_at?: string | null
          status?: string
          worker_id?: string | null
        }
        Update: {
          created_at?: string
          duration_ms?: number
          ended_at?: string | null
          id?: string
          lease_expires_at?: string | null
          owner_id?: string
          reason?: string | null
          started_at?: string | null
          status?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "omni_noop_jobs_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "omni_noop_workers"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_noop_workers: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string
          id: string
          key_hash: string
          name: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at: string
          id?: string
          key_hash: string
          name: string
          revoked_at?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          key_hash?: string
          name?: string
          revoked_at?: string | null
        }
        Relationships: []
      }
      omni_passkey_checks: {
        Row: {
          challenge: string
          confirmed_at: string | null
          created_at: string
          expires_at: string
          id: string
          kind: string
          owner_id: string
          purpose: string
          rp_id: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          challenge: string
          confirmed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          kind: string
          owner_id: string
          purpose: string
          rp_id: string
          used_at?: string | null
        }
        Update: {
          challenge?: string
          confirmed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          kind?: string
          owner_id?: string
          purpose?: string
          rp_id?: string
          used_at?: string | null
        }
        Relationships: []
      }
      omni_passkeys: {
        Row: {
          counter: number
          created_at: string
          credential_id: string
          id: string
          last_used_at: string | null
          name: string
          owner_id: string
          public_key: string
          rp_id: string
          transports: string[]
        }
        ComputedFields: never
        Insert: {
          counter?: number
          created_at?: string
          credential_id: string
          id?: string
          last_used_at?: string | null
          name: string
          owner_id: string
          public_key: string
          rp_id: string
          transports?: string[]
        }
        Update: {
          counter?: number
          created_at?: string
          credential_id?: string
          id?: string
          last_used_at?: string | null
          name?: string
          owner_id?: string
          public_key?: string
          rp_id?: string
          transports?: string[]
        }
        Relationships: []
      }
      omni_social_drafts: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          id: string
          owner_id: string
          project_id: string
          reviewed_at: string | null
          revision: number
          state: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          created_at?: string
          id?: string
          owner_id?: string
          project_id: string
          reviewed_at?: string | null
          revision?: number
          state?: string
          updated_at?: string
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          id?: string
          owner_id?: string
          project_id?: string
          reviewed_at?: string | null
          revision?: number
          state?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_social_drafts_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      omni_spend_ledger: {
        Row: {
          agent_id: string
          cents: number
          created_at: string
          id: number
          job_id: string | null
          note: string | null
          session_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          cents: number
          created_at?: string
          id?: never
          job_id?: string | null
          note?: string | null
          session_id?: string | null
        }
        Update: {
          agent_id?: string
          cents?: number
          created_at?: string
          id?: never
          job_id?: string | null
          note?: string | null
          session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "omni_spend_ledger_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_staging_job_approvals: {
        Row: {
          command_digest: string
          created_at: string
          decided_by: string
          expires_at: string
          job_id: string
          max_job_usd: number
          owner_id: string
          passkey_check_id: string
          repo: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          command_digest: string
          created_at?: string
          decided_by: string
          expires_at: string
          job_id: string
          max_job_usd: number
          owner_id: string
          passkey_check_id: string
          repo: string
          revoked_at?: string | null
        }
        Update: {
          command_digest?: string
          created_at?: string
          decided_by?: string
          expires_at?: string
          job_id?: string
          max_job_usd?: number
          owner_id?: string
          passkey_check_id?: string
          repo?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "omni_staging_job_approvals_passkey_check_id_fkey"
            columns: ["passkey_check_id"]
            isOneToOne: true
            referencedRelation: "omni_passkey_checks"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_staging_job_leases: {
        Row: {
          active: boolean
          expires_at: string
          job_id: string
          lease_id: string
          revoked_at: string | null
          sequence: number
          session_id: string
          worker_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          expires_at: string
          job_id: string
          lease_id: string
          revoked_at?: string | null
          sequence: number
          session_id: string
          worker_id: string
        }
        Update: {
          active?: boolean
          expires_at?: string
          job_id?: string
          lease_id?: string
          revoked_at?: string | null
          sequence?: number
          session_id?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_staging_job_leases_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "omni_staging_job_approvals"
            referencedColumns: ["job_id"]
          },
        ]
      }
      omni_staging_repo_allowlist: {
        Row: {
          created_at: string
          created_by: string
          enabled: boolean
          repo: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          enabled?: boolean
          repo: string
        }
        Update: {
          created_at?: string
          created_by?: string
          enabled?: boolean
          repo?: string
        }
        Relationships: []
      }
      omni_stop_outbox: {
        Row: {
          created_at: string
          delivered_at: string | null
          revision: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivered_at?: string | null
          revision?: never
        }
        Update: {
          created_at?: string
          delivered_at?: string | null
          revision?: never
        }
        Relationships: []
      }
      omni_task_handoffs: {
        Row: {
          created_at: string
          created_by: string
          detail: string
          jackboy_job_id: string | null
          job_kind: string
          last_checked_at: string | null
          payload_digest: string
          status: string
          task_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          detail?: string
          jackboy_job_id?: string | null
          job_kind: string
          last_checked_at?: string | null
          payload_digest: string
          status?: string
          task_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          detail?: string
          jackboy_job_id?: string | null
          job_kind?: string
          last_checked_at?: string | null
          payload_digest?: string
          status?: string
          task_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_task_handoffs_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: true
            referencedRelation: "omni_terminal_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_terminal_controls: {
        Row: {
          changed_at: string
          changed_by: string | null
          emergency_stop: boolean
          id: number
          reason: string
          revision: number
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          emergency_stop?: boolean
          id?: number
          reason?: string
          revision?: number
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          emergency_stop?: boolean
          id?: number
          reason?: string
          revision?: number
        }
        Relationships: []
      }
      omni_terminal_log: {
        Row: {
          actor_id: string
          command: string
          created_at: string
          id: string
          outcome: string
          session_id: string
          summary: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          command: string
          created_at?: string
          id?: string
          outcome: string
          session_id: string
          summary?: string
        }
        Update: {
          actor_id?: string
          command?: string
          created_at?: string
          id?: string
          outcome?: string
          session_id?: string
          summary?: string
        }
        Relationships: []
      }
      omni_terminal_tasks: {
        Row: {
          agent: string
          cancelled_at: string | null
          created_at: string
          created_by: string
          id: string
          instructions: string
          kind: string
          project_label: string
          repository: string | null
          source_delegation: string | null
          source_device: string | null
          state: string
        }
        ComputedFields: never
        Insert: {
          agent: string
          cancelled_at?: string | null
          created_at?: string
          created_by: string
          id: string
          instructions: string
          kind: string
          project_label: string
          repository?: string | null
          source_delegation?: string | null
          source_device?: string | null
          state?: string
        }
        Update: {
          agent?: string
          cancelled_at?: string | null
          created_at?: string
          created_by?: string
          id?: string
          instructions?: string
          kind?: string
          project_label?: string
          repository?: string | null
          source_delegation?: string | null
          source_device?: string | null
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_terminal_tasks_source_delegation_fkey"
            columns: ["source_delegation"]
            isOneToOne: false
            referencedRelation: "omni_delegations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "omni_terminal_tasks_source_device_fkey"
            columns: ["source_device"]
            isOneToOne: false
            referencedRelation: "omni_dock_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_workspace_approvals: {
        Row: {
          action_kind: string
          agent_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          description: string
          id: string
          job_id: string
          remote_id: string
          session_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          action_kind: string
          agent_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          description: string
          id?: string
          job_id: string
          remote_id: string
          session_id: string
          status?: string
        }
        Update: {
          action_kind?: string
          agent_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          description?: string
          id?: string
          job_id?: string
          remote_id?: string
          session_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_workspace_approvals_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "omni_workspace_approvals_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "omni_agent_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_workspace_audit: {
        Row: {
          actor: string
          agent_id: string | null
          at: string
          detail: NonNullable<Json>
          event: string
          id: number
          job_id: string | null
          output_head: string | null
          output_sha256: string | null
          session_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor: string
          agent_id?: string | null
          at?: string
          detail?: NonNullable<Json>
          event: string
          id?: never
          job_id?: string | null
          output_head?: string | null
          output_sha256?: string | null
          session_id?: string | null
        }
        Update: {
          actor?: string
          agent_id?: string | null
          at?: string
          detail?: NonNullable<Json>
          event?: string
          id?: never
          job_id?: string | null
          output_head?: string | null
          output_sha256?: string | null
          session_id?: string | null
        }
        Relationships: []
      }
      omni_workspace_sessions: {
        Row: {
          agent_id: string
          end_reason: string | null
          ended_at: string | null
          id: string
          last_activity_at: string
          model: string | null
          owner_id: string
          provider: string
          repo_ref: string | null
          repository: string | null
          sandbox_id: string | null
          sandbox_name: string | null
          started_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          end_reason?: string | null
          ended_at?: string | null
          id?: string
          last_activity_at?: string
          model?: string | null
          owner_id: string
          provider?: string
          repo_ref?: string | null
          repository?: string | null
          sandbox_id?: string | null
          sandbox_name?: string | null
          started_at?: string
        }
        Update: {
          agent_id?: string
          end_reason?: string | null
          ended_at?: string | null
          id?: string
          last_activity_at?: string
          model?: string | null
          owner_id?: string
          provider?: string
          repo_ref?: string | null
          repository?: string | null
          sandbox_id?: string | null
          sandbox_name?: string | null
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "omni_workspace_sessions_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "omni_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      omni_workspace_settings: {
        Row: {
          changed_at: string
          changed_by: string | null
          id: number
          reason: string | null
          terminal_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          id: number
          reason?: string | null
          terminal_enabled?: boolean
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          id?: number
          reason?: string | null
          terminal_enabled?: boolean
        }
        Relationships: []
      }
      owner_config: {
        Row: {
          id: number
          owner_email: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          owner_email: string
        }
        Update: {
          id?: number
          owner_email?: string
        }
        Relationships: []
      }
      owner_mfa_recovery_codes: {
        Row: {
          batch_id: string
          code_hash: string
          created_at: string
          id: string
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          code_hash: string
          created_at?: string
          id?: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          batch_id?: string
          code_hash?: string
          created_at?: string
          id?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      owner_mfa_recovery_events: {
        Row: {
          created_at: string
          detail: string
          event: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string
          event: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string
          detail?: string
          event?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      razul_agent_feedback: {
        Row: {
          agent: string
          created_at: string
          created_by: string
          finding_id: string
          id: string
          note: string
          verdict: string
        }
        ComputedFields: never
        Insert: {
          agent: string
          created_at?: string
          created_by: string
          finding_id: string
          id?: string
          note?: string
          verdict: string
        }
        Update: {
          agent?: string
          created_at?: string
          created_by?: string
          finding_id?: string
          id?: string
          note?: string
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_agent_feedback_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "razul_findings"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_agent_feeds: {
        Row: {
          agent: string
          alerts_enabled: boolean
          categories: string[]
          min_relevance: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent: string
          alerts_enabled?: boolean
          categories?: string[]
          min_relevance?: number
          updated_at?: string
        }
        Update: {
          agent?: string
          alerts_enabled?: boolean
          categories?: string[]
          min_relevance?: number
          updated_at?: string
        }
        Relationships: []
      }
      razul_agent_manifests: {
        Row: {
          agent_id: string
          app_id: string
          created_at: string
          created_by: string
          created_by_user: string | null
          id: string
          manifest: NonNullable<Json>
          manifest_sha256: string
          version: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          app_id: string
          created_at?: string
          created_by: string
          created_by_user?: string | null
          id?: string
          manifest: NonNullable<Json>
          manifest_sha256: string
          version: string
        }
        Update: {
          agent_id?: string
          app_id?: string
          created_at?: string
          created_by?: string
          created_by_user?: string | null
          id?: string
          manifest?: NonNullable<Json>
          manifest_sha256?: string
          version?: string
        }
        Relationships: []
      }
      razul_agent_releases: {
        Row: {
          agent_id: string
          app_id: string
          manifest_id: string
          previous_manifest_id: string | null
          proposal_id: string
          released_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          app_id: string
          manifest_id: string
          previous_manifest_id?: string | null
          proposal_id: string
          released_at?: string
        }
        Update: {
          agent_id?: string
          app_id?: string
          manifest_id?: string
          previous_manifest_id?: string | null
          proposal_id?: string
          released_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_agent_releases_manifest_id_fkey"
            columns: ["manifest_id"]
            isOneToOne: false
            referencedRelation: "razul_agent_manifests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "razul_agent_releases_previous_manifest_id_fkey"
            columns: ["previous_manifest_id"]
            isOneToOne: false
            referencedRelation: "razul_agent_manifests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "razul_agent_releases_proposal_id_fkey"
            columns: ["proposal_id"]
            isOneToOne: false
            referencedRelation: "razul_update_proposals"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_alert_events: {
        Row: {
          agent: string
          created_at: string
          finding_id: string
          id: string
          read_at: string | null
          relevance: number
        }
        ComputedFields: never
        Insert: {
          agent: string
          created_at?: string
          finding_id: string
          id?: string
          read_at?: string | null
          relevance: number
        }
        Update: {
          agent?: string
          created_at?: string
          finding_id?: string
          id?: string
          read_at?: string | null
          relevance?: number
        }
        Relationships: [
          {
            foreignKeyName: "razul_alert_events_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "razul_findings"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_control_audit: {
        Row: {
          action: string
          actor_id: string | null
          id: string
          occurred_at: string
          record_id: string
          record_type: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          id?: string
          occurred_at?: string
          record_id: string
          record_type: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          id?: string
          occurred_at?: string
          record_id?: string
          record_type?: string
        }
        Relationships: []
      }
      razul_dispatch_queue: {
        Row: {
          created_at: string
          created_by: string | null
          guardian_status: string
          id: string
          scout_type: string
          sentinel_id: string
          status: string
          task: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          guardian_status?: string
          id?: string
          scout_type: string
          sentinel_id: string
          status?: string
          task: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          guardian_status?: string
          id?: string
          scout_type?: string
          sentinel_id?: string
          status?: string
          task?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_dispatch_queue_sentinel_id_fkey"
            columns: ["sentinel_id"]
            isOneToOne: false
            referencedRelation: "razul_sentinels"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_evaluations: {
        Row: {
          id: string
          kind: string
          manifest_sha256: string
          passed: boolean
          proof_verified: boolean
          proposal_id: string
          ran_at: string
          runner: string
          summary: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          id?: string
          kind: string
          manifest_sha256: string
          passed: boolean
          proof_verified?: boolean
          proposal_id: string
          ran_at?: string
          runner: string
          summary?: NonNullable<Json>
        }
        Update: {
          id?: string
          kind?: string
          manifest_sha256?: string
          passed?: boolean
          proof_verified?: boolean
          proposal_id?: string
          ran_at?: string
          runner?: string
          summary?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "razul_evaluations_proposal_id_fkey"
            columns: ["proposal_id"]
            isOneToOne: false
            referencedRelation: "razul_update_proposals"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_findings: {
        Row: {
          category: string
          collected_at: string
          corroborations: number
          entities: string[]
          evidence_class: string
          evidence_strength: number
          id: string
          published_at: string | null
          relevance: number
          revision: number
          routed_to: string[]
          run_id: string | null
          source_id: string
          source_name: string
          summary: string
          title: string
          topic: string
          url: string
        }
        ComputedFields: never
        Insert: {
          category: string
          collected_at?: string
          corroborations?: number
          entities?: string[]
          evidence_class?: string
          evidence_strength?: number
          id?: string
          published_at?: string | null
          relevance?: number
          revision?: number
          routed_to?: string[]
          run_id?: string | null
          source_id: string
          source_name: string
          summary?: string
          title: string
          topic?: string
          url: string
        }
        Update: {
          category?: string
          collected_at?: string
          corroborations?: number
          entities?: string[]
          evidence_class?: string
          evidence_strength?: number
          id?: string
          published_at?: string | null
          relevance?: number
          revision?: number
          routed_to?: string[]
          run_id?: string | null
          source_id?: string
          source_name?: string
          summary?: string
          title?: string
          topic?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_findings_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "razul_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_job_state: {
        Row: {
          alert_threshold: number
          blocked_sources: string[]
          coverage: string[]
          id: number
          lease_owner: string | null
          lease_until: string | null
          paused_at: string | null
          paused_reason: string | null
          retention_days: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alert_threshold?: number
          blocked_sources?: string[]
          coverage?: string[]
          id?: number
          lease_owner?: string | null
          lease_until?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          retention_days?: number
          updated_at?: string
        }
        Update: {
          alert_threshold?: number
          blocked_sources?: string[]
          coverage?: string[]
          id?: number
          lease_owner?: string | null
          lease_until?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          retention_days?: number
          updated_at?: string
        }
        Relationships: []
      }
      razul_knowledge_docs: {
        Row: {
          body: string
          created_at: string
          created_by: string
          id: string
          namespace: string
          retrieved_at: string
          source_kind: string
          source_ref: string
          source_sha256: string
          title: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          created_by: string
          id?: string
          namespace: string
          retrieved_at: string
          source_kind: string
          source_ref: string
          source_sha256: string
          title: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by?: string
          id?: string
          namespace?: string
          retrieved_at?: string
          source_kind?: string
          source_ref?: string
          source_sha256?: string
          title?: string
        }
        Relationships: []
      }
      razul_project_passports: {
        Row: {
          architecture: string
          created_at: string
          documentation_url: string | null
          features: string[]
          id: string
          lessons: string[]
          pending_tasks: string[]
          permissions: string[]
          project: string
          provenance: string
          purpose: string
          resident_agent: string
          status: string
          tools: string[]
          updated_at: string
          verified_tests: string[]
          version: number
        }
        ComputedFields: never
        Insert: {
          architecture?: string
          created_at?: string
          documentation_url?: string | null
          features?: string[]
          id?: string
          lessons?: string[]
          pending_tasks?: string[]
          permissions?: string[]
          project: string
          provenance?: string
          purpose?: string
          resident_agent: string
          status?: string
          tools?: string[]
          updated_at?: string
          verified_tests?: string[]
          version?: number
        }
        Update: {
          architecture?: string
          created_at?: string
          documentation_url?: string | null
          features?: string[]
          id?: string
          lessons?: string[]
          pending_tasks?: string[]
          permissions?: string[]
          project?: string
          provenance?: string
          purpose?: string
          resident_agent?: string
          status?: string
          tools?: string[]
          updated_at?: string
          verified_tests?: string[]
          version?: number
        }
        Relationships: []
      }
      razul_provisioning_events: {
        Row: {
          actor: string
          agent_id: string | null
          app_id: string | null
          at: string
          detail: NonNullable<Json>
          event: string
          id: number
          proposal_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor: string
          agent_id?: string | null
          app_id?: string | null
          at?: string
          detail?: NonNullable<Json>
          event: string
          id?: never
          proposal_id?: string | null
        }
        Update: {
          actor?: string
          agent_id?: string | null
          app_id?: string | null
          at?: string
          detail?: NonNullable<Json>
          event?: string
          id?: never
          proposal_id?: string | null
        }
        Relationships: []
      }
      razul_query_cache: {
        Row: {
          answer: NonNullable<Json>
          created_at: string
          question_hash: string
          scope_key: string
        }
        ComputedFields: never
        Insert: {
          answer: NonNullable<Json>
          created_at?: string
          question_hash: string
          scope_key?: string
        }
        Update: {
          answer?: NonNullable<Json>
          created_at?: string
          question_hash?: string
          scope_key?: string
        }
        Relationships: []
      }
      razul_query_log: {
        Row: {
          agent: string
          cached: boolean
          created_at: string
          id: string
          question_hash: string
          result_count: number
        }
        ComputedFields: never
        Insert: {
          agent: string
          cached?: boolean
          created_at?: string
          id?: string
          question_hash: string
          result_count?: number
        }
        Update: {
          agent?: string
          cached?: boolean
          created_at?: string
          id?: string
          question_hash?: string
          result_count?: number
        }
        Relationships: []
      }
      razul_runs: {
        Row: {
          alerts: number
          duplicates: number
          fetched: number
          finished_at: string | null
          id: string
          inserted: number
          source_errors: NonNullable<Json>
          started_at: string
          status: string
          trigger: string
        }
        ComputedFields: never
        Insert: {
          alerts?: number
          duplicates?: number
          fetched?: number
          finished_at?: string | null
          id?: string
          inserted?: number
          source_errors?: NonNullable<Json>
          started_at?: string
          status?: string
          trigger: string
        }
        Update: {
          alerts?: number
          duplicates?: number
          fetched?: number
          finished_at?: string | null
          id?: string
          inserted?: number
          source_errors?: NonNullable<Json>
          started_at?: string
          status?: string
          trigger?: string
        }
        Relationships: []
      }
      razul_sentinel_events: {
        Row: {
          created_at: string
          id: string
          kind: string
          payload: NonNullable<Json>
          sentinel_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          payload: NonNullable<Json>
          sentinel_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          payload?: NonNullable<Json>
          sentinel_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_sentinel_events_sentinel_id_fkey"
            columns: ["sentinel_id"]
            isOneToOne: false
            referencedRelation: "razul_sentinels"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_sentinels: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          last_seen_at: string | null
          name: string
          scopes: string[]
          status: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          last_seen_at?: string | null
          name: string
          scopes?: string[]
          status?: string
          token_hash: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          last_seen_at?: string | null
          name?: string
          scopes?: string[]
          status?: string
          token_hash?: string
        }
        Relationships: []
      }
      razul_source_checks: {
        Row: {
          checked_at: string
          error_code: string | null
          fetched: number
          id: string
          inserted: number
          run_id: string
          source_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          error_code?: string | null
          fetched?: number
          id?: string
          inserted?: number
          run_id: string
          source_id: string
          status: string
        }
        Update: {
          checked_at?: string
          error_code?: string | null
          fetched?: number
          id?: string
          inserted?: number
          run_id?: string
          source_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_source_checks_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "razul_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "razul_source_checks_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "razul_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      razul_sources: {
        Row: {
          active: boolean
          added_at: string
          category: string
          id: string
          kind: string
          name: string
          terms_note: string
          url: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          added_at?: string
          category: string
          id: string
          kind: string
          name: string
          terms_note: string
          url: string
        }
        Update: {
          active?: boolean
          added_at?: string
          category?: string
          id?: string
          kind?: string
          name?: string
          terms_note?: string
          url?: string
        }
        Relationships: []
      }
      razul_update_proposals: {
        Row: {
          agent_id: string
          app_id: string
          approved_at: string | null
          approved_by: string | null
          changes: NonNullable<Json>
          created_at: string
          escalations: NonNullable<Json>
          escalations_acknowledged: boolean
          id: string
          manifest_id: string
          note: string
          owner_id: string
          previous_manifest_id: string | null
          proposed_by: string
          revision: number
          stage: number | null
          stage_healthy: boolean | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          app_id: string
          approved_at?: string | null
          approved_by?: string | null
          changes?: NonNullable<Json>
          created_at?: string
          escalations?: NonNullable<Json>
          escalations_acknowledged?: boolean
          id?: string
          manifest_id: string
          note?: string
          owner_id: string
          previous_manifest_id?: string | null
          proposed_by: string
          revision?: number
          stage?: number | null
          stage_healthy?: boolean | null
          status?: string
          updated_at?: string
        }
        Update: {
          agent_id?: string
          app_id?: string
          approved_at?: string | null
          approved_by?: string | null
          changes?: NonNullable<Json>
          created_at?: string
          escalations?: NonNullable<Json>
          escalations_acknowledged?: boolean
          id?: string
          manifest_id?: string
          note?: string
          owner_id?: string
          previous_manifest_id?: string | null
          proposed_by?: string
          revision?: number
          stage?: number | null
          stage_healthy?: boolean | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "razul_update_proposals_manifest_id_fkey"
            columns: ["manifest_id"]
            isOneToOne: true
            referencedRelation: "razul_agent_manifests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "razul_update_proposals_previous_manifest_id_fkey"
            columns: ["previous_manifest_id"]
            isOneToOne: false
            referencedRelation: "razul_agent_manifests"
            referencedColumns: ["id"]
          },
        ]
      }
      studio_assets: {
        Row: {
          byte_size: number
          created_at: string
          gain_db: number | null
          id: string
          metrics: Json | null
          owner_id: string
          privacy_consent: boolean
          project_id: string
          rights_consent: boolean
          role: string
          sha256: string | null
          source_id: string | null
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          created_at?: string
          gain_db?: number | null
          id?: string
          metrics?: Json | null
          owner_id?: string
          privacy_consent: boolean
          project_id: string
          rights_consent: boolean
          role: string
          sha256?: string | null
          source_id?: string | null
        }
        Update: {
          byte_size?: number
          created_at?: string
          gain_db?: number | null
          id?: string
          metrics?: Json | null
          owner_id?: string
          privacy_consent?: boolean
          project_id?: string
          rights_consent?: boolean
          role?: string
          sha256?: string | null
          source_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "studio_assets_project_id_owner_id_fkey"
            columns: ["project_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "beta_projects"
            referencedColumns: ["id", "owner_id"]
          },
          {
            foreignKeyName: "studio_assets_source_id_owner_id_fkey"
            columns: ["source_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "studio_assets"
            referencedColumns: ["id", "owner_id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          granted_by: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          granted_by?: string | null
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          granted_by?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitation: {
        Args: { _token_hash: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      account_mfa_assert_step_up: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      account_mfa_consume_recovery_code: {
        Args: { _hash: string; _user: string }
        Returns: string
      }
      account_mfa_record_disabled: {
        Args: { _ok: boolean; _removed: number; _user: string }
        Returns: undefined
      }
      account_mfa_recovery_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          remaining: number
        }[]
      }
      account_mfa_set_recovery_codes: {
        Args: { _hashes: string[] }
        Returns: number
      }
      activation_activation_begin: {
        Args: { _attempt: string; _kind: string }
        Returns: Json
      }
      activation_activation_finish: {
        Args: {
          _attempt: string
          _evidence: Json
          _kind: string
          _ok: boolean
          _reason: string
        }
        Returns: string
      }
      activation_activation_revoke: { Args: { _kind: string }; Returns: string }
      activation_approval_decide: {
        Args: {
          _action: string
          _cap_confirmed: boolean
          _daily_confirmed: boolean
          _expires_at: string
          _note: string
          _step: number
        }
        Returns: {
          approval_expires_at: string | null
          approver_id: string | null
          decided_at: string | null
          note: string
          revision: number
          spend_confirmations: Json | null
          status: string
          step: number
        }[]
        SetofOptions: {
          from: "*"
          to: "activation_approvals"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      activation_approval_record_check: {
        Args: {
          _actor: string
          _details: Json
          _mode: string
          _status: string
          _step: number
          _summary: string
          _version: number
        }
        Returns: undefined
      }
      activation_attempt_outcome: {
        Args: { _attempt: string; _kind: string }
        Returns: string
      }
      activation_autonomy_authorized: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      activation_autonomy_authorized_impl: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      activation_effective: { Args: { _kind: string }; Returns: boolean }
      activation_effective_impl: { Args: { _kind: string }; Returns: boolean }
      activation_prereq_blocker: { Args: { _kind: string }; Returns: string }
      activation_rollback_confirmed: {
        Args: { _attempt: string; _kind: string }
        Returns: undefined
      }
      assert_fresh_mfa: {
        Args: { _max_age_seconds?: number }
        Returns: undefined
      }
      assert_razul_owner: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      caller_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["app_role"]
      }
      cancel_omni_agent_run: {
        Args: { _id: string }
        Returns: {
          consent: boolean
          created_at: string
          error_message: string | null
          error_status: number | null
          finished_at: string | null
          gateway_run_id: string | null
          id: string
          input_tokens: number | null
          message: string
          model: string
          output_tokens: number | null
          owner_id: string
          project_id: string
          result: string
          status: string
          total_tokens: number | null
        }
        SetofOptions: {
          from: "*"
          to: "omni_agent_runs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_knowledge_lease: { Args: { _minutes: number }; Returns: boolean }
      claim_owned_knowledge_lease: {
        Args: { _minutes?: number; _owner: string }
        Returns: boolean
      }
      claim_owned_razul_lease: {
        Args: { _minutes: number; _owner: string }
        Returns: boolean
      }
      claim_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      claude_estimate_cents: {
        Args: {
          _in_price: number
          _in_tokens: number
          _out_price: number
          _out_tokens: number
        }
        Returns: number
      }
      claude_owner_set_engine: {
        Args: { _agent: string; _enabled: boolean; _model: string }
        Returns: Json
      }
      claude_owner_set_price: {
        Args: { _in: number; _model: string; _out: number }
        Returns: Json
      }
      claude_reserve: {
        Args: {
          _agent: string
          _input_chars: number
          _max_output_tokens: number
          _model: string
          _run_id: string
        }
        Returns: Json
      }
      claude_settle: {
        Args: {
          _input_tokens: number
          _output_tokens: number
          _run_id: string
          _status: string
        }
        Returns: Json
      }
      create_invitation: {
        Args: {
          _email: string
          _expires_at: string
          _role: Database["public"]["Enums"]["app_role"]
          _token_hash: string
        }
        Returns: string
      }
      decline_invitation: { Args: { _token_hash: string }; Returns: undefined }
      evolution_config_save: {
        Args: {
          _branch: string
          _command: string
          _expected_revision: number
          _output: string
          _project: string
          _source: string
        }
        Returns: {
          branch: string
          build_command: string
          created_at: string
          id: string
          output_directory: string
          owner_id: string
          project_id: string
          revision: number
          source_url: string
        }
        SetofOptions: {
          from: "*"
          to: "evolution_project_configs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      evolution_project_create: {
        Args: { _brief: string; _name: string }
        Returns: string
      }
      evolution_treasury_cancel_journal: {
        Args: { _journal_id: string }
        Returns: Json
      }
      evolution_treasury_create_account: {
        Args: {
          _daily_limit: number
          _name: string
          _per_transfer_limit: number
          _request_id: string
        }
        Returns: Json
      }
      evolution_treasury_post_journal: {
        Args: { _amount_confirmation: number; _journal_id: string }
        Returns: Json
      }
      evolution_treasury_prepare_journal: {
        Args: {
          _amount: number
          _destination: string
          _kind: string
          _note: string
          _request_id: string
          _source: string
        }
        Returns: Json
      }
      evolution_treasury_read_snapshot: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      evolution_treasury_set_limits: {
        Args: {
          _account_id: string
          _daily_limit: number
          _per_transfer_limit: number
        }
        Returns: Json
      }
      evolution_treasury_verify_recipient: {
        Args: { _account_id: string; _expected_name: string }
        Returns: Json
      }
      forge_release_transition: {
        Args: {
          _action: string
          _approve?: boolean
          _id: string
          _owned_site?: boolean
          _privacy?: boolean
          _rights?: boolean
          _sha256: string
        }
        Returns: {
          asset_id: string | null
          canon_id: string | null
          content: NonNullable<Json>
          created_at: string
          id: string
          kind: string
          owner_id: string
          prepared_at: string | null
          project_id: string
          reviewed_at: string | null
          revision: number
          sha256: string
          state: string
        }
        SetofOptions: {
          from: "*"
          to: "forge_creator_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_knowledge_reader: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_razul_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      jackboy_dispatch_callback_snapshot: {
        Args: { _expected_status?: string; _job: string; _op: string }
        Returns: Json
      }
      jackboy_dispatch_owner_grant: {
        Args: {
          _digest: string
          _expires: string
          _id: string
          _jackboy_owner: string
          _job: string
          _op: string
          _project: string
          _repo: string
        }
        Returns: Json
      }
      jackboy_dispatch_quarantine: {
        Args: {
          _digest: string
          _grant: string
          _job: string
          _kind: string
          _nonce: string
          _op: string
          _owner: string
          _project: string
          _repo: string
        }
        Returns: Json
      }
      jackboy_manual_blocked: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      jackboy_manual_blocked_impl: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      jackboy_permit_active: {
        Args: { _job: string; _kind: string }
        Returns: boolean
      }
      jackboy_permit_close: {
        Args: { _job: string; _reason: string; _status: string }
        Returns: string
      }
      jackboy_permit_record: {
        Args: {
          _daily: number
          _digest: string
          _expires_at: string
          _job: string
          _kind: string
          _per_call: number
          _per_task: number
          _permit_id: string
          _renewals: number
          _signature_digest: string
        }
        Returns: string
      }
      jackboy_permit_record_unlocked: {
        Args: {
          _daily: number
          _digest: string
          _expires_at: string
          _job: string
          _kind: string
          _per_call: number
          _per_task: number
          _permit_id: string
          _renewals: number
          _signature_digest: string
        }
        Returns: string
      }
      jackboy_permit_stop_job: {
        Args: { _job: string; _kind: string; _reason: string }
        Returns: undefined
      }
      jackboy_permits_enforce: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      jackboy_safety_clear: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      jackboy_safety_clear_impl: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      jackboy_safety_enforce_freshness: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      jackboy_safety_halt: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      jackboy_safety_record: {
        Args: {
          _cancellation: string
          _code_enabled: boolean
          _code_stop: boolean
          _expires_at: string
          _nonce: string
          _observed_at: string
          _paused: boolean
          _proof_digest: string
          _reason: string
          _source: string
        }
        Returns: string
      }
      jackboy_safety_record_v2: {
        Args: {
          _active_permits: number
          _authorization_expires_at: string
          _autonomous_allowed: boolean
          _blocked_by: string
          _cancellation: string
          _code_enabled: boolean
          _code_stop: boolean
          _expires_at: string
          _manual_allowed: boolean
          _nonce: string
          _observed_at: string
          _paused: boolean
          _proof_digest: string
          _reason: string
          _source: string
        }
        Returns: string
      }
      list_invitations: {
        Args: Record<PropertyKey, never>
        Returns: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          created_by: string
          declined_at: string | null
          email: string
          expires_at: string
          id: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["app_role"]
          token_hash: string
        }[]
        SetofOptions: {
          from: "*"
          to: "invitations"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_members: {
        Args: Record<PropertyKey, never>
        Returns: {
          email: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }[]
      }
      list_omni_agent_runs: {
        Args: { _project: string }
        Returns: {
          consent: boolean
          created_at: string
          error_message: string | null
          error_status: number | null
          finished_at: string | null
          gateway_run_id: string | null
          id: string
          input_tokens: number | null
          message: string
          model: string
          output_tokens: number | null
          owner_id: string
          project_id: string
          result: string
          status: string
          total_tokens: number | null
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_agent_runs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      neuro_change: {
        Args: {
          p_action: string
          p_component: string
          p_expected: number
          p_note: string
          p_profile: Json
          p_target: number
        }
        Returns: number
      }
      neuro_register: {
        Args: { p_key: string; p_name: string }
        Returns: string
      }
      neuro_register_ecosystem: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      omni_api_key_create: {
        Args: {
          _days: number
          _key_hash: string
          _key_prefix: string
          _name: string
          _scopes: string[]
        }
        Returns: string
      }
      omni_api_key_issue: {
        Args: {
          _expiry_days: number
          _key_hash: string
          _key_prefix: string
          _name: string
          _never_expires: boolean
          _scopes: string[]
        }
        Returns: string
      }
      omni_api_key_revoke: { Args: { _id: string }; Returns: undefined }
      omni_api_key_rotate: {
        Args: { _id: string; _key_hash: string; _key_prefix: string }
        Returns: undefined
      }
      omni_api_key_verify: {
        Args: { _key_hash: string; _scope: string }
        Returns: string
      }
      omni_autonomy_end_all: {
        Args: { _agent: string; _reason: string }
        Returns: undefined
      }
      omni_code_halt: {
        Args: { _agent: string; _reason: string }
        Returns: undefined
      }
      omni_delegated_chat_ready: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      omni_delegation_authorize: {
        Args: {
          _audience: string
          _client_id: string
          _code_challenge: string
          _code_hash: string
          _redirect_uri: string
          _scopes: string[]
        }
        Returns: Json
      }
      omni_delegation_begin_chat: {
        Args: {
          _audience: string
          _input_chars: number
          _message_count: number
          _model: string
          _token_hash: string
        }
        Returns: Json
      }
      omni_delegation_chat_memory: {
        Args: {
          _agent: string
          _audience: string
          _run_id: string
          _token_hash: string
        }
        Returns: Json
      }
      omni_delegation_chat_save: {
        Args: { _agent: string; _body: string; _run_id: string; _title: string }
        Returns: Json
      }
      omni_delegation_check_chat: {
        Args: { _audience: string; _run_id: string; _token_hash: string }
        Returns: Json
      }
      omni_delegation_engage_stop: {
        Args: { _audience: string; _token_hash: string }
        Returns: Json
      }
      omni_delegation_exchange: {
        Args: {
          _client_id: string
          _code_challenge: string
          _code_hash: string
          _redirect_uri: string
          _token_hash: string
          _token_prefix: string
        }
        Returns: Json
      }
      omni_delegation_finish_chat: {
        Args: {
          _error_reason: string
          _error_status: number
          _gateway_run_id: string
          _input_tokens: number
          _output_tokens: number
          _pause_message: string
          _pause_status: number
          _reply_chars: number
          _run_id: string
          _status: string
          _total_tokens: number
        }
        Returns: Json
      }
      omni_delegation_fusion_plan_context: {
        Args: { _audience: string; _task_id: string; _token_hash: string }
        Returns: Json
      }
      omni_delegation_fusion_plan_gate: {
        Args: { _audience: string; _token_hash: string }
        Returns: Json
      }
      omni_delegation_hold_task: {
        Args: {
          _agent: string
          _audience: string
          _id: string
          _instructions: string
          _repository: string
          _title: string
          _token_hash: string
        }
        Returns: Json
      }
      omni_delegation_owner_ok: { Args: { _uid: string }; Returns: boolean }
      omni_delegation_owner_revoke: { Args: { _id: string }; Returns: Json }
      omni_delegation_read_tasks: {
        Args: { _audience: string; _task_id?: string; _token_hash: string }
        Returns: Json
      }
      omni_delegation_revoke: { Args: { _token_hash: string }; Returns: Json }
      omni_delegation_status: { Args: { _token_hash: string }; Returns: Json }
      omni_delegation_use: {
        Args: { _audience: string; _scope: string; _token_hash: string }
        Returns: Json
      }
      omni_dock_approve: {
        Args: { _device: string; _permissions: string[] }
        Returns: {
          app_version: string
          approved_at: string | null
          approved_by: string | null
          branch_kind: string
          claimed_at: string
          id: string
          invite_id: string
          key_fingerprint: string
          label: string
          last_seen_at: string | null
          permissions: string[]
          platform: string
          public_key: NonNullable<Json>
          reported_capabilities: string[]
          requested_permissions: string[]
          revision: number
          revoke_reason: string
          revoked_at: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_dock_devices"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_dock_cancel_invite: { Args: { _id: string }; Returns: undefined }
      omni_dock_claim: {
        Args: {
          _app_version: string
          _capabilities: string[]
          _code_hash: string
          _fingerprint: string
          _label: string
          _platform: string
          _public_key: Json
        }
        Returns: Json
      }
      omni_dock_create_invite: {
        Args: {
          _code_hash: string
          _kind: string
          _minutes: number
          _requested: string[]
        }
        Returns: {
          branch_kind: string
          cancelled_at: string | null
          code_hash: string
          consumed_at: string | null
          consumed_device: string | null
          created_at: string
          created_by: string
          expires_at: string
          id: string
          requested_permissions: string[]
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_dock_invites"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_dock_engage_stop: { Args: { _device: string }; Returns: boolean }
      omni_dock_handoff_status: { Args: { _device: string }; Returns: Json }
      omni_dock_hold_task: {
        Args: {
          _agent: string
          _device: string
          _id: string
          _instructions: string
          _kind: string
          _project: string
          _repository: string
        }
        Returns: Json
      }
      omni_dock_log: {
        Args: {
          _detail: string
          _device: string
          _event: string
          _outcome: string
        }
        Returns: undefined
      }
      omni_dock_revoke: {
        Args: { _device: string; _reason: string }
        Returns: {
          app_version: string
          approved_at: string | null
          approved_by: string | null
          branch_kind: string
          claimed_at: string
          id: string
          invite_id: string
          key_fingerprint: string
          label: string
          last_seen_at: string | null
          permissions: string[]
          platform: string
          public_key: NonNullable<Json>
          reported_capabilities: string[]
          requested_permissions: string[]
          revision: number
          revoke_reason: string
          revoked_at: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_dock_devices"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_dock_set_permissions: {
        Args: { _device: string; _permissions: string[]; _revision: number }
        Returns: {
          app_version: string
          approved_at: string | null
          approved_by: string | null
          branch_kind: string
          claimed_at: string
          id: string
          invite_id: string
          key_fingerprint: string
          label: string
          last_seen_at: string | null
          permissions: string[]
          platform: string
          public_key: NonNullable<Json>
          reported_capabilities: string[]
          requested_permissions: string[]
          revision: number
          revoke_reason: string
          revoked_at: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_dock_devices"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_dock_touch: {
        Args: {
          _app_version: string
          _capabilities: string[]
          _device: string
          _event: string
          _nonce: string
        }
        Returns: Json
      }
      omni_dock_valid_permissions: { Args: { _p: string[] }; Returns: boolean }
      omni_execution_permit_live: { Args: { _job: string }; Returns: boolean }
      omni_fusion_plan_ready: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      omni_fusion_planner_ready: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      omni_fusion_session_create: {
        Args: { _first_agent: string; _max_replies: number; _topic: string }
        Returns: string
      }
      omni_fusion_session_delete: {
        Args: { _session_id: string }
        Returns: boolean
      }
      omni_fusion_session_stop: {
        Args: { _session_id: string }
        Returns: boolean
      }
      omni_fusion_turn_begin: { Args: { _session_id: string }; Returns: Json }
      omni_fusion_turn_check: { Args: { _turn_id: string }; Returns: Json }
      omni_fusion_turn_finish: {
        Args: {
          _error_reason: string
          _error_status: number
          _gateway_run_id: string
          _input_tokens: number
          _output_tokens: number
          _pause_message: string
          _pause_status: number
          _reply: string
          _status: string
          _total_tokens: number
          _turn_id: string
        }
        Returns: Json
      }
      omni_memory_delete: {
        Args: { _agent: string; _id: string }
        Returns: boolean
      }
      omni_memory_delete_all: { Args: { _agent: string }; Returns: number }
      omni_memory_list: {
        Args: { _agent: string }
        Returns: {
          agent_id: string
          body: string
          body_sha256: string
          created_at: string
          id: string
          kind: string
          owner_id: string
          source_kind: string
          source_ref: string
          title: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_agent_memories"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_memory_save: {
        Args: {
          _agent: string
          _body: string
          _kind: string
          _source_kind: string
          _source_ref: string
          _title: string
        }
        Returns: string
      }
      omni_memory_set_chat_use: {
        Args: { _agent: string; _on: boolean }
        Returns: boolean
      }
      omni_memory_set_save_chats: {
        Args: { _agent: string; _on: boolean }
        Returns: boolean
      }
      omni_memory_valid_agent: { Args: { _agent: string }; Returns: boolean }
      omni_noop_enqueue: { Args: { _duration_ms: number }; Returns: string }
      omni_noop_jobs_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          ended_at: string
          id: string
          reason: string
          started_at: string
          status: string
          worker_id: string
        }[]
      }
      omni_noop_sweep: { Args: Record<PropertyKey, never>; Returns: number }
      omni_noop_worker_action: {
        Args: { _hash: string; _job?: string; _op: string }
        Returns: Json
      }
      omni_noop_worker_create: {
        Args: { _hash: string; _hours: number; _name: string }
        Returns: string
      }
      omni_noop_worker_revoke: { Args: { _id: string }; Returns: undefined }
      omni_noop_workers_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          expires_at: string
          id: string
          name: string
          revoked_at: string
        }[]
      }
      omni_social_transition: {
        Args: {
          _action: string
          _approve?: boolean
          _content?: Json
          _id?: string
          _project?: string
          _revision?: number
        }
        Returns: {
          content: NonNullable<Json>
          created_at: string
          id: string
          owner_id: string
          project_id: string
          reviewed_at: string | null
          revision: number
          state: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "omni_social_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      omni_staging_approve_job: {
        Args: {
          _command_digest: string
          _expires_at: string
          _job: string
          _max_job_usd: number
          _passkey_check_id: string
          _repo: string
        }
        Returns: string
      }
      omni_staging_consume_approval_check: {
        Args: { _passkey_check_id: string }
        Returns: string
      }
      omni_staging_controls_list: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      omni_staging_issue_lease: {
        Args: {
          _job: string
          _nonce: string
          _session: string
          _worker: string
        }
        Returns: Json
      }
      omni_staging_lease_stop_released: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      omni_staging_renew_lease: {
        Args: { _job: string; _lease: string }
        Returns: Json
      }
      omni_staging_revoke_approval: {
        Args: { _job: string; _passkey_check_id: string }
        Returns: undefined
      }
      omni_staging_revoke_lease: { Args: { _job: string }; Returns: undefined }
      omni_staging_set_repo: {
        Args: { _enabled: boolean; _passkey_check_id?: string; _repo: string }
        Returns: undefined
      }
      omni_stop_delivered: { Args: { _revision: number }; Returns: undefined }
      omni_stop_engaged: { Args: Record<PropertyKey, never>; Returns: boolean }
      omni_stop_engaged_impl: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      omni_stop_pending: { Args: Record<PropertyKey, never>; Returns: number }
      omni_task_handoff_begin: {
        Args: { _digest: string; _kind: string; _task: string }
        Returns: {
          created_at: string
          created_by: string
          detail: string
          jackboy_job_id: string | null
          job_kind: string
          last_checked_at: string | null
          payload_digest: string
          status: string
          task_id: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_task_handoffs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_task_handoff_record: {
        Args: {
          _actor: string
          _detail: string
          _job: string
          _status: string
          _task: string
        }
        Returns: boolean
      }
      omni_terminal_cancel_task: {
        Args: { _id: string }
        Returns: {
          agent: string
          cancelled_at: string | null
          created_at: string
          created_by: string
          id: string
          instructions: string
          kind: string
          project_label: string
          repository: string | null
          source_delegation: string | null
          source_device: string | null
          state: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_terminal_tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_terminal_engage_stop: {
        Args: { _reason: string }
        Returns: {
          changed_at: string
          changed_by: string | null
          emergency_stop: boolean
          id: number
          reason: string
          revision: number
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_terminal_controls"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_terminal_queue_task: {
        Args: {
          _agent: string
          _id: string
          _instructions: string
          _kind: string
          _project: string
          _repository: string
        }
        Returns: {
          agent: string
          cancelled_at: string | null
          created_at: string
          created_by: string
          id: string
          instructions: string
          kind: string
          project_label: string
          repository: string | null
          source_delegation: string | null
          source_device: string | null
          state: string
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_terminal_tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_terminal_record: {
        Args: {
          _command: string
          _outcome: string
          _session: string
          _summary: string
        }
        Returns: string
      }
      omni_terminal_release_stop: {
        Args: { _reason: string }
        Returns: {
          changed_at: string
          changed_by: string | null
          emergency_stop: boolean
          id: number
          reason: string
          revision: number
        }[]
        SetofOptions: {
          from: "*"
          to: "omni_terminal_controls"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      omni_terminal_secret_like: { Args: { _text: string }; Returns: boolean }
      owner_mfa_consume_recovery_code: {
        Args: { _hash: string; _user: string }
        Returns: string
      }
      owner_mfa_finish_recovery: {
        Args: { _hash: string; _ok: boolean; _removed: number; _user: string }
        Returns: undefined
      }
      owner_mfa_recovery_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          remaining: number
        }[]
      }
      owner_mfa_set_recovery_codes: {
        Args: { _hashes: string[] }
        Returns: number
      }
      razul_add_knowledge: {
        Args: {
          _body: string
          _namespace: string
          _retrieved_at: string
          _source_kind: string
          _source_ref: string
          _title: string
        }
        Returns: string
      }
      razul_configure: {
        Args: {
          _blocked_sources: string[]
          _coverage: string[]
          _retention_days: number
          _threshold: number
        }
        Returns: undefined
      }
      razul_decide_proposal: {
        Args: {
          _acknowledge: boolean
          _action: string
          _id: string
          _stage: number
        }
        Returns: undefined
      }
      razul_delete_knowledge: { Args: { _id: string }; Returns: undefined }
      razul_dispatch_scout: {
        Args: { _scout_type: string; _sentinel_id: string; _task: string }
        Returns: string
      }
      razul_enroll_sentinel: {
        Args: {
          _hours: number
          _name: string
          _scopes: string[]
          _token_hash: string
        }
        Returns: string
      }
      razul_increment_corroboration: {
        Args: { _url: string }
        Returns: undefined
      }
      razul_pause: { Args: { _reason: string }; Returns: undefined }
      razul_propose_manifest: {
        Args: {
          _changes: Json
          _escalations: Json
          _manifest: Json
          _note: string
          _static: Json
        }
        Returns: string
      }
      razul_resume: { Args: Record<PropertyKey, never>; Returns: undefined }
      razul_revoke_sentinel: { Args: { _id: string }; Returns: undefined }
      razul_sentinel_verify: {
        Args: { _id: string; _kind: string; _token_hash: string }
        Returns: boolean
      }
      razul_set_subscription: {
        Args: {
          _agent: string
          _categories: string[]
          _enabled: boolean
          _floor: number
        }
        Returns: undefined
      }
      razul_upsert_passport: {
        Args: {
          _architecture: string
          _documentation_url: string
          _features: string[]
          _lessons: string[]
          _pending_tasks: string[]
          _permissions: string[]
          _project: string
          _provenance: string
          _purpose: string
          _resident_agent: string
          _status: string
          _tools: string[]
          _verified_tests: string[]
        }
        Returns: string
      }
      release_owned_knowledge_lease: {
        Args: { _owner: string }
        Returns: boolean
      }
      release_owned_razul_lease: { Args: { _owner: string }; Returns: boolean }
      remove_member: { Args: { _user_id: string }; Returns: undefined }
      revoke_invitation: { Args: { _id: string }; Returns: undefined }
      start_omni_agent_run: {
        Args: {
          _consent: boolean
          _id: string
          _message: string
          _project: string
        }
        Returns: {
          consent: boolean
          created_at: string
          error_message: string | null
          error_status: number | null
          finished_at: string | null
          gateway_run_id: string | null
          id: string
          input_tokens: number | null
          message: string
          model: string
          output_tokens: number | null
          owner_id: string
          project_id: string
          result: string
          status: string
          total_tokens: number | null
        }
        SetofOptions: {
          from: "*"
          to: "omni_agent_runs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      app_role: "owner" | "admin" | "tester"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["owner", "admin", "tester"],
    },
  },
} as const
