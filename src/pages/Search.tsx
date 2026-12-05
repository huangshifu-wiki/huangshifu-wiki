import React from 'react'
import { Search as SearchIcon } from '@/src/components/icons'
import { ViewModeSelector } from '../components/ViewModeSelector'
import { useUserPreferences } from '../context/UserPreferencesContext'
import { useSearchPage } from '../hooks/useSearchPage'
import { SearchBox } from '../components/search/SearchBox'
import { SearchFilters } from '../components/search/SearchFilters'
import { SearchResults } from '../components/search/SearchResults'
import { usePublicFeatures } from '../hooks/usePublicFeatures'
import { Seo } from '../components/Seo'
import { MoreBackLink } from '../components/SmartBackLink'
import { SEARCH_SEO_METADATA } from '../lib/seo'

const Search: React.FC = () => {
  const { preferences, setViewMode } = useUserPreferences()
  const viewMode = preferences.viewMode
  const { features, loading: featuresLoading } = usePublicFeatures()
  const semanticSearchEnabled = features.semanticSearch
  const hotKeywordsEnabled = featuresLoading ? false : features.searchHotKeywordsEnabled

  const {
    state,
    searchHistory,
    tabItems,
    performSearch,
    searchCategoryPage,
    handleQueryChange,
    handleImageSearch,
    toggleDetail,
    toggleTag,
    updateFilters,
    resetFilters,
    setActiveTab,
    setShowFilters,
    fetchImageSearchPage,
    dismissSuggestions,
    removeSearchHistoryItem,
    clearSearchHistory,
  } = useSearchPage({ hotKeywordsEnabled })

  React.useEffect(() => {
    if (!semanticSearchEnabled && state.filters.semanticImageSearch) {
      updateFilters({ semanticImageSearch: false })
    }
  }, [semanticSearchEnabled, state.filters.semanticImageSearch, updateFilters])

  return (
    <div className="gufeng-search-page mobile-page-shell">
      <Seo metadata={SEARCH_SEO_METADATA} />
      <div className="mobile-page-container search-page">
        <MoreBackLink />
        <header className="mobile-page-header">
          <div className="mobile-page-titlebar">
            <h1 className="mobile-page-title mobile-page-icon-title">
              <SearchIcon aria-hidden="true" />
              搜索
            </h1>
            <div className="mobile-action-row">
              <ViewModeSelector value={viewMode} onChange={setViewMode} size="sm" />
            </div>
          </div>
        </header>

        <SearchBox
          query={state.query}
          suggestions={state.suggestions}
          aiSearching={state.aiSearching}
          semanticImageSearch={state.filters.semanticImageSearch}
          includeDetail={state.includeDetail}
          semanticSearchEnabled={semanticSearchEnabled}
          searchHistory={searchHistory}
          onQueryChange={handleQueryChange}
          onSearch={performSearch}
          onImageSearch={handleImageSearch}
          onToggleSemanticSearch={(checked) => {
            if (semanticSearchEnabled) {
              updateFilters({ semanticImageSearch: checked })
            }
          }}
          onToggleDetail={toggleDetail}
          onDismissSuggestions={dismissSuggestions}
          onRemoveSearchHistoryItem={removeSearchHistoryItem}
          onClearSearchHistory={clearSearchHistory}
        />

        <SearchFilters
          filters={state.filters}
          hotKeywords={state.hotKeywords}
          showFilters={state.showFilters}
          semanticSearchEnabled={semanticSearchEnabled}
          onToggleShowFilters={() => setShowFilters(!state.showFilters)}
          onToggleTag={toggleTag}
          onUpdateFilters={updateFilters}
          onResetFilters={resetFilters}
          onApplyFilters={() => performSearch(state.query)}
          onSearchKeyword={(keyword) => performSearch(keyword)}
        />

        <SearchResults
          state={state}
          viewMode={viewMode}
          tabItems={tabItems}
          onTabChange={setActiveTab}
          onCategoryPageChange={searchCategoryPage}
          onMixedPageChange={fetchImageSearchPage}
          onRetry={
            state.query
              ? () =>
                  void performSearch(state.query, undefined, undefined, {
                    preservePagination: true,
                  })
              : undefined
          }
        />
      </div>
    </div>
  )
}

export default Search
